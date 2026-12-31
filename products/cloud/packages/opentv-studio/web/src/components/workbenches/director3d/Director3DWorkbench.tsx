import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiAiGenerate3dLine from 'open-design-ui/icons/ai-generate-3d-line';
import RiResetLeftLine from 'open-design-ui/icons/reset-left-line';
import RiArrowGoBackLine from 'open-design-ui/icons/arrow-go-back-line';
import RiArrowGoForwardLine from 'open-design-ui/icons/arrow-go-forward-line';
import RiBox3Line from 'open-design-ui/icons/box-3-line';
import RiCameraLensLine from 'open-design-ui/icons/camera-lens-line';
import RiCameraLine from 'open-design-ui/icons/camera-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiResetRightLine from 'open-design-ui/icons/reset-right-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiCodeSSlashLine from 'open-design-ui/icons/code-s-slash-line';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiDragMove2Line from 'open-design-ui/icons/drag-move-2-line';
import RiExpandDiagonalLine from 'open-design-ui/icons/expand-diagonal-line';
import RiEyeLine from 'open-design-ui/icons/eye-line';
import RiEyeOffLine from 'open-design-ui/icons/eye-off-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiFocusMode from 'open-design-ui/icons/focus-mode';
import RiGridLine from 'open-design-ui/icons/grid-line';
import RiGroupLine from 'open-design-ui/icons/group-line';
import RiImageLine from 'open-design-ui/icons/image-line';
import RiLayoutLeftLine from 'open-design-ui/icons/layout-left-line';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiNodeTree from 'open-design-ui/icons/node-tree';
import RiSave3Line from 'open-design-ui/icons/save-3-line';
import RiScreenshot2Line from 'open-design-ui/icons/screenshot-2-line';
import RiSearchLine from 'open-design-ui/icons/search-line';
import RiSendPlane2Line from 'open-design-ui/icons/send-plane-2-line';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import RiStackLine from 'open-design-ui/icons/stack-line';
import RiSunLine from 'open-design-ui/icons/sun-line';
import RiUpload2Line from 'open-design-ui/icons/upload-2-line';
import RiUserAddLine from 'open-design-ui/icons/user-add-line';
import RiVidiconLine from 'open-design-ui/icons/vidicon-line';
import { DirectorChairIcon, DuplicateIcon } from '@/components/common/ToolIcons';
import { Badge } from 'open-design-ui/badge';
import { Button } from 'open-design-ui/button';
import { cn } from 'open-design-ui/cn';
import { Input } from 'open-design-ui/input';
import { InputNumber } from 'open-design-ui/input-number';
import { Slider } from 'open-design-ui/slider';
import { Tabs, TabsList, TabsPanel, TabsTrigger } from 'open-design-ui/tabs';
import type {
  AssetItem,
  AssetRef,
  CanvasNode,
  CanvasNodeData,
  ScultaPreset,
  Stage3DActor,
  Stage3DCameraPin,
  Stage3DPoseJoints,
  Stage3DPosePreset,
  Stage3DProp,
  Stage3DPropKind,
  Stage3DSnapshot,
  Stage3DState,
} from '@shared/types';
import { api } from '@/api/client';
import { useWindowInsets } from '@/components/chrome/useWindowInsets';
import { SelectDropdown } from '@/components/common/SelectDropdown';
import { useAppStore } from '@/store/useAppStore';
import { trackUiClick } from '@/tracking/tracert';
import { openMediaLightbox } from '@/utils/nodeVisuals';
import {
  Director3DViewport,
  type Director3DViewportController,
  type DirectorEntitySelection,
  type DirectorTransformMode,
  type DirectorViewMode,
} from './Director3DViewport';
import { useI18n } from '@/store/useI18n';
import { ACTOR_SWATCH_COLORS, createStageActor, resolveStageActors, STAGE_ACTOR_LIMIT } from '@/utils/stage3dActors';
import { POSE_ORDER, POSE_PRESETS } from './mannequin';
import {
  ASPECT_RATIO_OPTIONS,
  PROP_CATALOG,
  PROP_SWATCH_COLORS,
  SHOT_PRESETS,
  applyFormationActors,
  buildSceneFromPrompt,
  focalLengthToFov,
  fovToFocalLength,
  type DirectorAspectRatio,
  type DirectorFormationId,
  type DirectorLightingPreset,
} from './sceneBuilder';
import { LazyStyle } from '@/components/common/LazyStyle';
import director3dCss from './director3d.css?inline';

export interface Director3DWorkbenchProps {
  nodeId: string;
}

type LeftRailTab = 'scene' | 'actors' | 'cameras' | 'props' | 'lighting' | 'snapshots';

const LIGHTING_OPTIONS: Array<{
  id: DirectorLightingPreset;
  zh: string;
  en: string;
}> = [
  { id: 'studio', zh: '棚拍 Studio', en: 'Studio' },
  { id: 'cyber', zh: '赛博 Cyber', en: 'Cyber' },
  { id: 'golden', zh: '落日 Golden', en: 'Golden' },
];

const JOINT_CONTROLS: Array<{
  key: keyof Stage3DPoseJoints;
  zh: string;
  en: string;
  minDeg: number;
  maxDeg: number;
}> = [
  { key: 'headYaw', zh: '头部左右', en: 'Head Yaw', minDeg: -75, maxDeg: 75 },
  { key: 'headPitch', zh: '头部俯仰', en: 'Head Pitch', minDeg: -45, maxDeg: 45 },
  { key: 'torsoLean', zh: '躯干前倾', en: 'Torso Lean', minDeg: -35, maxDeg: 65 },
  { key: 'leftArmRaise', zh: '左臂抬起', en: 'Left Arm', minDeg: -60, maxDeg: 155 },
  { key: 'rightArmRaise', zh: '右臂抬起', en: 'Right Arm', minDeg: -60, maxDeg: 155 },
  { key: 'leftElbow', zh: '左肘弯曲', en: 'Left Elbow', minDeg: 0, maxDeg: 135 },
  { key: 'rightElbow', zh: '右肘弯曲', en: 'Right Elbow', minDeg: 0, maxDeg: 135 },
  { key: 'leftLegSwing', zh: '左腿摆动', en: 'Left Leg', minDeg: -70, maxDeg: 95 },
  { key: 'rightLegSwing', zh: '右腿摆动', en: 'Right Leg', minDeg: -70, maxDeg: 95 },
];

function radToDeg(rad: number): number {
  let deg = Math.round((rad * 180) / Math.PI);
  while (deg > 180) deg -= 360;
  while (deg < -180) deg += 360;
  return deg;
}

function degToRad(deg: number): number {
  return Math.round(((deg * Math.PI) / 180) * 1000) / 1000;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function toAssetRef(item: AssetItem): AssetRef {
  return {
    id: item.id,
    relativePath: item.relativePath,
    url: item.url,
    kind: item.kind,
    category: item.category,
    role: item.role,
    mimeType: item.mimeType,
    name: item.name,
    width: item.width,
    height: item.height,
    durationSec: item.durationSec,
    sizeBytes: item.sizeBytes,
    createdAt: item.createdAt,
  };
}

function makeDefaultCameras(isZh: boolean): Stage3DCameraPin[] {
  return [
    {
      id: 'cam-1',
      label: isZh ? 'Cam 1 全景' : 'Cam 1 Wide',
      position: [3.8, 2.4, 4.2],
      target: [0, 1.0, 0],
      fov: 45,
      focalLengthMm: 29,
      aspectRatio: '16:9',
      shotPreset: 'ws',
    },
    {
      id: 'cam-2',
      label: isZh ? 'Cam 2 过肩' : 'Cam 2 OTS',
      position: [-1.8, 1.65, 2.2],
      target: [0.6, 1.25, -0.3],
      fov: 40,
      focalLengthMm: 33,
      aspectRatio: '16:9',
      shotPreset: 'ms',
    },
    {
      id: 'cam-3',
      label: isZh ? 'Cam 3 低仰拍' : 'Cam 3 Low',
      position: [1.6, 0.55, 2.6],
      target: [0, 1.55, 0],
      fov: 42,
      focalLengthMm: 31,
      aspectRatio: '16:9',
      shotPreset: 'ms',
    },
    {
      id: 'cam-4',
      label: isZh ? 'Cam 4 俯拍' : 'Cam 4 Top',
      position: [0.2, 5.2, 1.8],
      target: [0, 0.5, 0],
      fov: 48,
      focalLengthMm: 27,
      aspectRatio: '16:9',
      shotPreset: 'ws',
    },
  ];
}

function resolveStageState(raw: Stage3DState | undefined, isZh: boolean, actorLabel: string): Stage3DState {
  const cameras =
    raw?.cameras && raw.cameras.length > 0 ? raw.cameras : makeDefaultCameras(isZh);
  const actors = resolveStageActors(raw?.actors, actorLabel);
  const activeCameraId =
    raw?.activeCameraId && cameras.some((c) => c.id === raw.activeCameraId)
      ? raw.activeCameraId
      : cameras[0]?.id;
  const startCameraId =
    raw?.startCameraId && cameras.some((c) => c.id === raw.startCameraId)
      ? raw.startCameraId
      : cameras[0]?.id;
  const endCameraId =
    raw?.endCameraId && cameras.some((c) => c.id === raw.endCameraId)
      ? raw.endCameraId
      : (cameras[1]?.id ?? cameras[0]?.id);

  return {
    glbRelativePath: raw?.glbRelativePath,
    presetId: raw?.presetId ?? 'interior-stage-room',
    lightingPreset: raw?.lightingPreset ?? 'studio',
    showGrid: raw?.showGrid ?? true,
    activeCameraId,
    startCameraId,
    endCameraId,
    cameras,
    actors,
    props: raw?.props ?? [],
    backdropImagePath: raw?.backdropImagePath,
    scenePrompt: raw?.scenePrompt ?? '',
    keyLightAngle: raw?.keyLightAngle ?? 42,
    ambientIntensity: raw?.ambientIntensity ?? 1,
    snapshots: raw?.snapshots ?? [],
  };
}

function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

export const Director3DWorkbench: React.FC<Director3DWorkbenchProps> = ({ nodeId }) => {
  const locale = useAppStore((s) => s.locale);
  const project = useAppStore((s) => s.getActiveProject());
  const activeCanvasId = useAppStore((s) => s.activeCanvasId);
  const projectAssets = useAppStore((s) => s.projectAssets);
  const canvas = useAppStore((s) => s.getActiveCanvas());
  const updateNode = useAppStore((s) => s.updateNode);
  const addNode = useAppStore((s) => s.addNode);
  const refreshProjectAssets = useAppStore((s) => s.refreshProjectAssets);
  const openModal = useAppStore((s) => s.openModal);
  const closeModal = useAppStore((s) => s.closeModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const copy = useI18n().stageActors;
  const isZh = locale === 'zh-CN';
  const windowInsets = useWindowInsets();
  const headerInsetStyle: React.CSSProperties | undefined = windowInsets
    ? {
        minHeight: windowInsets.minHeight,
        ...(windowInsets.paddingLeft ? { paddingLeft: windowInsets.paddingLeft + 8 } : {}),
        ...(windowInsets.paddingRight ? { paddingRight: windowInsets.paddingRight + 8 } : {}),
      }
    : undefined;

  const stageNode = useMemo<CanvasNode | undefined>(() => {
    if (!canvas) return undefined;
    if (nodeId) {
      const exact = canvas.nodes.find((n) => n.id === nodeId);
      if (exact) return exact;
    }
    return canvas.nodes.find((n) => n.type === 'stage3d');
  }, [canvas, nodeId]);

  const effectiveNodeId = stageNode?.id ?? nodeId;
  const stage = useMemo(
    () => resolveStageState(stageNode?.data.stage3d, isZh, copy.actor),
    [stageNode?.data.stage3d, isZh, copy.actor],
  );

  // Local UI state
  const [leftOpen, setLeftOpen] = useState(true);
  const [leftTab, setLeftTab] = useState<LeftRailTab>('scene');
  const [viewMode, setViewMode] = useState<DirectorViewMode>('director');
  const [transformMode, setTransformMode] = useState<DirectorTransformMode>('translate');
  const [showRuleOfThirds, setShowRuleOfThirds] = useState(true);
  const [selectedEntity, setSelectedEntity] = useState<DirectorEntitySelection>(
    () => (stage.actors[0] ? { kind: 'actor', id: stage.actors[0].id } : null),
  );
  const [inspectorTab, setInspectorTab] = useState<'props' | 'pose'>('props');
  const [hierarchySearch, setHierarchySearch] = useState('');
  const [scenePromptText, setScenePromptText] = useState(stage.scenePrompt ?? '');

  // Undo / Redo history for Stage3DState
  const [undoStack, setUndoStack] = useState<Stage3DState[]>([]);
  const [redoStack, setRedoStack] = useState<Stage3DState[]>([]);
  const lastCommittedRef = useRef<Stage3DState>(stage);
  lastCommittedRef.current = stage;

  // Sculta & Async operation states
  const [presets, setPresets] = useState<ScultaPreset[]>([]);
  const [buildingPresetId, setBuildingPresetId] = useState<string | null>(null);
  const [uploadingModel, setUploadingModel] = useState(false);
  const [uploadingBackdrop, setUploadingBackdrop] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [recordingMove, setRecordingMove] = useState(false);
  const [previewingMove, setPreviewingMove] = useState(false);
  const [meshStats, setMeshStats] = useState<{ meshes: number; triangles: number }>({
    meshes: 0,
    triangles: 0,
  });

  const viewportRef = useRef<Director3DViewportController | null>(null);
  const modelFileInputRef = useRef<HTMLInputElement | null>(null);
  const backdropFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    void api
      .listScultaPresets()
      .then((list) => {
        if (!cancelled && list.length > 0) setPresets(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const commitStage = useCallback(
    (
      next: Stage3DState,
      options?: { recordUndo?: boolean; extraData?: Partial<CanvasNodeData> },
    ) => {
      if (!effectiveNodeId) return;
      if (options?.recordUndo !== false) {
        const prevSnap = lastCommittedRef.current;
        setUndoStack((prev) => [...prev.slice(-24), prevSnap]);
        setRedoStack([]);
      }
      updateNode(effectiveNodeId, {
        ...(options?.extraData ?? {}),
        stage3d: next,
      });
    },
    [effectiveNodeId, updateNode],
  );

  const patchStage = useCallback(
    (
      patch: Partial<Stage3DState>,
      options?: { recordUndo?: boolean; extraData?: Partial<CanvasNodeData> },
    ) => {
      commitStage({ ...lastCommittedRef.current, ...patch }, options);
    },
    [commitStage],
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0 || !effectiveNodeId) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s, lastCommittedRef.current]);
    updateNode(effectiveNodeId, { stage3d: prev });
  }, [undoStack, effectiveNodeId, updateNode]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0 || !effectiveNodeId) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s, lastCommittedRef.current]);
    updateNode(effectiveNodeId, { stage3d: next });
  }, [redoStack, effectiveNodeId, updateNode]);

  // Keyboard shortcuts (W/E/R, Undo/Redo, Escape)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        closeModal();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        if (isTyping) return;
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (isTyping) return;
      const lower = e.key.toLowerCase();
      if (lower === 'w') setTransformMode('translate');
      else if (lower === 'e') setTransformMode('rotate');
      else if (lower === 'r') setTransformMode('scale');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeModal, handleUndo, handleRedo]);

  const resolveAssetUrl = useCallback(
    (relativePath: string): string | null => {
      if (!project || !relativePath) return null;
      const assets = projectAssets[project.id] ?? [];
      const matched = assets.find((a) => a.relativePath === relativePath);
      return api.getAssetFileUrl(project.id, matched ?? relativePath);
    },
    [project, projectAssets],
  );

  const scultaUrl = useMemo(
    () => (stage.glbRelativePath ? resolveAssetUrl(stage.glbRelativePath) : null),
    [stage.glbRelativePath, resolveAssetUrl],
  );

  const backdropUrl = useMemo(
    () => (stage.backdropImagePath ? resolveAssetUrl(stage.backdropImagePath) : null),
    [stage.backdropImagePath, resolveAssetUrl],
  );

  const activeCamera = useMemo(
    () =>
      stage.cameras.find((c) => c.id === stage.activeCameraId) ?? stage.cameras[0],
    [stage.cameras, stage.activeCameraId],
  );

  const startCamera = useMemo(
    () =>
      stage.cameras.find((c) => c.id === stage.startCameraId) ?? stage.cameras[0],
    [stage.cameras, stage.startCameraId],
  );

  const endCamera = useMemo(
    () =>
      stage.cameras.find((c) => c.id === stage.endCameraId) ??
      stage.cameras[1] ??
      stage.cameras[0],
    [stage.cameras, stage.endCameraId],
  );

  const selectedActor = useMemo(
    () =>
      selectedEntity?.kind === 'actor'
        ? stage.actors.find((a) => a.id === selectedEntity.id)
        : undefined,
    [selectedEntity, stage.actors],
  );

  const selectedProp = useMemo(
    () =>
      selectedEntity?.kind === 'prop'
        ? (stage.props ?? []).find((p) => p.id === selectedEntity.id)
        : undefined,
    [selectedEntity, stage.props],
  );

  const selectedCamera = useMemo(
    () =>
      selectedEntity?.kind === 'camera'
        ? stage.cameras.find((c) => c.id === selectedEntity.id)
        : undefined,
    [selectedEntity, stage.cameras],
  );

  // Keep selectedEntity valid if actors/props/cameras are replaced externally
  useEffect(() => {
    if (!selectedEntity) return;
    const stillExists =
      (selectedEntity.kind === 'actor' &&
        stage.actors.some((a) => a.id === selectedEntity.id)) ||
      (selectedEntity.kind === 'prop' &&
        (stage.props ?? []).some((p) => p.id === selectedEntity.id)) ||
      (selectedEntity.kind === 'camera' &&
        stage.cameras.some((c) => c.id === selectedEntity.id));
    if (!stillExists) {
      setSelectedEntity(
        stage.actors[0] ? { kind: 'actor', id: stage.actors[0].id } : null,
      );
    }
  }, [selectedEntity, stage.actors, stage.props, stage.cameras]);

  // Live transform callbacks from 3D Gizmo / Orbit
  const handleUpdateActorTransform = useCallback(
    (
      actorId: string,
      patch: Partial<Pick<Stage3DActor, 'position' | 'rotation' | 'rotationY' | 'scale'>>,
    ) => {
      const curr = lastCommittedRef.current;
      const nextActors = curr.actors.map((a) =>
        a.id === actorId ? { ...a, ...patch } : a,
      );
      commitStage({ ...curr, actors: nextActors }, { recordUndo: false });
    },
    [commitStage],
  );

  const handleUpdatePropTransform = useCallback(
    (
      propId: string,
      patch: Partial<Pick<Stage3DProp, 'position' | 'rotation' | 'scale'>>,
    ) => {
      const curr = lastCommittedRef.current;
      const nextProps = (curr.props ?? []).map((p) =>
        p.id === propId ? { ...p, ...patch } : p,
      );
      commitStage({ ...curr, props: nextProps }, { recordUndo: false });
    },
    [commitStage],
  );

  const handleUpdateCameraPose = useCallback(
    (
      cameraId: string,
      pose: {
        position: [number, number, number];
        target?: [number, number, number];
        fov?: number;
      },
    ) => {
      const curr = lastCommittedRef.current;
      const nextCameras = curr.cameras.map((c) =>
        c.id === cameraId
          ? {
              ...c,
              position: pose.position,
              ...(pose.target ? { target: pose.target } : {}),
              ...(pose.fov !== undefined ? { fov: pose.fov } : {}),
            }
          : c,
      );
      commitStage({ ...curr, cameras: nextCameras }, { recordUndo: false });
    },
    [commitStage],
  );

  // Actor CRUD & Formation
  const handleAddActor = () => {
    const newActor = createStageActor(stage.actors, copy.actor, -Math.PI / 2);
    if (!newActor) {
      pushToast(copy.limit(STAGE_ACTOR_LIMIT), 'info');
      return;
    }
    patchStage({ actors: [...stage.actors, newActor] });
    setSelectedEntity({ kind: 'actor', id: newActor.id });
  };

  const handleUpdateActor = (actorId: string, patch: Partial<Stage3DActor>) => {
    const nextActors = stage.actors.map((a) =>
      a.id === actorId ? { ...a, ...patch } : a,
    );
    patchStage({ actors: nextActors });
  };

  const handleDeleteActor = (actorId: string) => {
    if (stage.actors.length <= 1) return;
    const remaining = stage.actors.filter((a) => a.id !== actorId);
    patchStage({ actors: remaining });
    if (selectedEntity?.kind === 'actor' && selectedEntity.id === actorId) {
      setSelectedEntity(remaining[0] ? { kind: 'actor', id: remaining[0].id } : null);
    }
  };

  const handleApplyFormation = (formation: DirectorFormationId) => {
    const nextActors = applyFormationActors(stage.actors, formation);
    patchStage({ actors: nextActors });
  };

  // Prop CRUD & Uploads
  const handleAddProp = (kind: Exclude<Stage3DPropKind, 'glb'>) => {
    const spec = PROP_CATALOG.find((p) => p.kind === kind) ?? PROP_CATALOG[0];
    const count = (stage.props ?? []).length;
    const newProp: Stage3DProp = {
      id: `prop-${Date.now().toString(36)}`,
      label: isZh ? `${spec.labelZh} ${count + 1}` : `${spec.labelEn} ${count + 1}`,
      kind: spec.kind,
      position: [((count % 3) - 1) * 1.4, 0, -1.2 + Math.floor(count / 3) * 1.1],
      rotation: [0, 0, 0],
      scale: [...spec.defaultScale],
      color: spec.defaultColor,
      visible: true,
    };
    patchStage({ props: [...(stage.props ?? []), newProp] });
    setSelectedEntity({ kind: 'prop', id: newProp.id });
  };

  const handleUpdateProp = (propId: string, patch: Partial<Stage3DProp>) => {
    const nextProps = (stage.props ?? []).map((p) =>
      p.id === propId ? { ...p, ...patch } : p,
    );
    patchStage({ props: nextProps });
  };

  const handleDuplicateProp = (prop: Stage3DProp) => {
    const copy: Stage3DProp = {
      ...prop,
      id: `prop-${Date.now().toString(36)}`,
      label: `${prop.label} (2)`,
      position: [prop.position[0] + 0.6, prop.position[1], prop.position[2] + 0.6],
    };
    patchStage({ props: [...(stage.props ?? []), copy] });
    setSelectedEntity({ kind: 'prop', id: copy.id });
  };

  const handleDeleteProp = (propId: string) => {
    const remaining = (stage.props ?? []).filter((p) => p.id !== propId);
    patchStage({ props: remaining });
    if (selectedEntity?.kind === 'prop' && selectedEntity.id === propId) {
      setSelectedEntity(null);
    }
  };

  const handleBuildScultaPreset = async (preset: ScultaPreset) => {
    if (!project) {
      pushToast(isZh ? '请先打开一个项目' : 'Open a project first', 'warning');
      return;
    }
    setBuildingPresetId(preset.id);
    try {
      const res = await api.buildSculta3d(project.id, {
        name: preset.id,
        code: preset.code,
        unit: preset.unit ?? 'm',
        views: 'quad',
        strict: true,
        canvasId: activeCanvasId ?? undefined,
      });
      patchStage({
        presetId: preset.id,
        glbRelativePath: res.glbAsset.relativePath,
      });
      await refreshProjectAssets(project.id);
      pushToast(
        isZh
          ? `已加载场景白模：${preset.name}`
          : `Loaded 3D set: ${preset.nameEn}`,
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBuildingPresetId(null);
    }
  };

  const handleUploadModelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !project) return;
    setUploadingModel(true);
    try {
      const uploaded = await api.uploadAsset(project.id, file, {
        category: 'model3d',
        role: 'scene',
      });
      await refreshProjectAssets(project.id);
      const newProp: Stage3DProp = {
        id: `prop-${Date.now().toString(36)}`,
        label: file.name.replace(/\.(glb|gltf|obj)$/i, ''),
        kind: 'glb',
        glbRelativePath: uploaded.relativePath,
        position: [0, 0, -0.8],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        color: '#22d3ee',
        visible: true,
      };
      const latestStage = lastCommittedRef.current;
      patchStage({ props: [...(latestStage.props ?? []), newProp] });
      setSelectedEntity({ kind: 'prop', id: newProp.id });
      pushToast(
        isZh ? `已导入 3D 模型：${file.name}` : `Imported 3D model: ${file.name}`,
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setUploadingModel(false);
    }
  };

  const handleUploadBackdrop = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !project) return;
    setUploadingBackdrop(true);
    try {
      const uploaded = await api.uploadAsset(project.id, file, {
        category: 'scene',
        role: 'reference',
      });
      await refreshProjectAssets(project.id);
      patchStage({ backdropImagePath: uploaded.relativePath });
      pushToast(
        isZh ? '已加载 360° 全景环境图' : 'Loaded 360° backdrop image',
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setUploadingBackdrop(false);
    }
  };

  // Camera CRUD
  const handleAddCameraFromView = () => {
    const pose = viewportRef.current?.getCameraPose();
    if (!pose) return;
    const idx = stage.cameras.length + 1;
    const focalMm = fovToFocalLength(pose.fov);
    const newPin: Stage3DCameraPin = {
      id: `cam-${Date.now().toString(36)}`,
      label: isZh ? `Cam ${idx} 机位` : `Cam ${idx}`,
      position: pose.position,
      target: pose.target,
      fov: pose.fov,
      focalLengthMm: focalMm,
      aspectRatio: activeCamera?.aspectRatio ?? '16:9',
    };
    patchStage({
      cameras: [...stage.cameras, newPin],
      activeCameraId: newPin.id,
    });
    setSelectedEntity({ kind: 'camera', id: newPin.id });
    pushToast(
      isZh ? `已保存机位：${newPin.label}` : `Saved camera pin: ${newPin.label}`,
      'success',
    );
  };

  const handleUpdateCamera = (camId: string, patch: Partial<Stage3DCameraPin>) => {
    const nextCameras = stage.cameras.map((c) =>
      c.id === camId ? { ...c, ...patch } : c,
    );
    patchStage({ cameras: nextCameras });
  };

  const handleOverwriteCameraWithCurrentView = (camId: string) => {
    const pose = viewportRef.current?.getCameraPose();
    if (!pose) return;
    handleUpdateCamera(camId, {
      position: pose.position,
      target: pose.target,
      fov: pose.fov,
      focalLengthMm: fovToFocalLength(pose.fov),
    });
    pushToast(
      isZh ? '已用当前视口位置更新机位' : 'Updated camera pin from current viewport',
      'info',
    );
  };

  const handleDeleteCamera = (camId: string) => {
    if (stage.cameras.length <= 1) return;
    const remaining = stage.cameras.filter((c) => c.id !== camId);
    patchStage({
      cameras: remaining,
      activeCameraId:
        stage.activeCameraId === camId ? remaining[0]?.id : stage.activeCameraId,
      startCameraId:
        stage.startCameraId === camId ? remaining[0]?.id : stage.startCameraId,
      endCameraId:
        stage.endCameraId === camId
          ? (remaining[1]?.id ?? remaining[0]?.id)
          : stage.endCameraId,
    });
    if (selectedEntity?.kind === 'camera' && selectedEntity.id === camId) {
      setSelectedEntity(remaining[0] ? { kind: 'camera', id: remaining[0].id } : null);
    }
  };

  // AI Natural-Language Scene Prompt Builder
  const handleBuildScenePrompt = () => {
    const trimmed = scenePromptText.trim();
    if (!trimmed) return;
    const built = buildSceneFromPrompt(trimmed, isZh);
    patchStage({
      scenePrompt: trimmed,
      props: built.props,
      actors: built.actors,
      cameras: built.cameras,
      activeCameraId: built.cameras[0]?.id,
      startCameraId: built.cameras[0]?.id,
      endCameraId: built.cameras[1]?.id ?? built.cameras[0]?.id,
      lightingPreset: built.lightingPreset,
      presetId: built.suggestedScultaPresetId,
    });
    setSelectedEntity(
      built.actors[0] ? { kind: 'actor', id: built.actors[0].id } : null,
    );
    pushToast(
      isZh
        ? `已根据描述搭建 3D 片场（${built.actors.length} 角色 · ${built.props.length} 道具 · ${built.cameras.length} 机位）`
        : `Built 3D scene (${built.actors.length} actors, ${built.props.length} props, ${built.cameras.length} cameras)`,
      'success',
    );
  };

  // Capture & Canvas Sync Operations
  const getStageNodePos = () => {
    const c = useAppStore.getState().getActiveCanvas();
    const n = c?.nodes.find((item) => item.id === effectiveNodeId);
    return n?.position ?? { x: 180, y: 140 };
  };

  const handleCaptureCurrentViewToCanvas = async () => {
    if (!project) {
      pushToast(isZh ? '请先打开一个项目' : 'Open a project first', 'warning');
      return;
    }
    if (!viewportRef.current || capturing) return;
    trackUiClick('director_3d', 'capture_view', {
      option_value: viewMode,
      work_id: project.id,
    });
    setCapturing(true);
    try {
      const targetAspect: DirectorAspectRatio =
        viewMode === 'camera' ? (activeCamera?.aspectRatio ?? '16:9') : '16:9';
      const blob = await viewportRef.current.captureView({
        aspectRatio: targetAspect,
        hideHelpers: true,
      });
      if (!blob) throw new Error(isZh ? '无法截取 3D 画面' : 'Failed to capture 3D view');

      const camLabel = viewMode === 'camera' ? (activeCamera?.label ?? 'Cam') : (isZh ? '导演视角' : 'Director');
      const file = new File([blob], `stage3d-snap-${Date.now()}.png`, { type: 'image/png' });
      const uploaded = await api.uploadAsset(project.id, file, {
        category: 'scene',
        role: 'reference',
      });
      const assetRef = toAssetRef(uploaded);

      const pos = getStageNodePos();
      const actorNames = stage.actors
        .filter((a) => a.visible !== false)
        .map((a) => a.label)
        .join('、');

      addNode('image', {
        connectFromId: effectiveNodeId,
        position: { x: pos.x + 480, y: pos.y + (stage.snapshots?.length ?? 0) * 60 },
        data: {
          label: `${camLabel} · 3D`,
          status: 'completed',
          mode: 'image-to-image',
          aspectRatio: targetAspect === '2.39:1' ? '16:9' : targetAspect,
          inputAssets: [assetRef],
          outputAssets: [assetRef],
          prompt: isZh
            ? `严格保持 3D 导演台「${camLabel}」构图、透视与角色站位${actorNames ? `（${actorNames}）` : ''}，精绘为电影级质感分镜画面`
            : `Preserve exact 3D Director framing "${camLabel}" and actor blocking${actorNames ? ` (${actorNames})` : ''}, render as cinematic film keyframe`,
        },
      });

      const snap: Stage3DSnapshot = {
        id: `snap-${Date.now().toString(36)}`,
        cameraId: viewMode === 'camera' ? (activeCamera?.id ?? 'director') : 'director',
        label: camLabel,
        assetPath: uploaded.relativePath,
        createdAt: new Date().toISOString(),
      };
      patchStage(
        { snapshots: [snap, ...(stage.snapshots ?? [])].slice(0, 24) },
        { extraData: { status: 'completed', outputAssets: [assetRef] } },
      );
      await refreshProjectAssets(project.id);
      pushToast(
        isZh ? `已截取「${camLabel}」并发送到画布` : `Captured "${camLabel}" to canvas`,
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setCapturing(false);
    }
  };

  const handleSyncAllCameras = async () => {
    if (!project) {
      pushToast(isZh ? '请先打开一个项目' : 'Open a project first', 'warning');
      return;
    }
    if (!viewportRef.current || syncingAll) return;
    trackUiClick('director_3d', 'sync_all_cameras', {
      camera_count: stage.cameras.length,
      work_id: project.id,
    });

    setSyncingAll(true);
    try {
      const originPos = getStageNodePos();
      const updatedCameras: Stage3DCameraPin[] = [];
      const newSnapshots: Stage3DSnapshot[] = [];
      let createdCount = 0;
      let updatedCount = 0;
      const actorSummary = stage.actors
        .filter((a) => a.visible !== false)
        .map((a) => a.label)
        .join('、');

      for (let i = 0; i < stage.cameras.length; i += 1) {
        const pin = stage.cameras[i];
        const fov =
          pin.focalLengthMm !== undefined
            ? focalLengthToFov(pin.focalLengthMm)
            : (pin.fov ?? 45);
        await nextAnimationFrame();
        const blob = await viewportRef.current.captureView({
          pose: { position: pin.position, target: pin.target, fov },
          aspectRatio: pin.aspectRatio ?? '16:9',
          hideHelpers: true,
        });
        if (!blob) continue;

        const file = new File([blob], `stage3d-${pin.id}-${Date.now()}.png`, {
          type: 'image/png',
        });
        const uploaded = await api.uploadAsset(project.id, file, {
          category: 'scene',
          role: 'reference',
        });
        const assetRef = toAssetRef(uploaded);
        const promptText = isZh
          ? `严格保持 3D 片场「${pin.label}」机位构图、空间透视与人物站位${actorSummary ? `（${actorSummary}）` : ''}，精绘为电影级质感分镜画面`
          : `Preserve exact 3D stage "${pin.label}" camera framing, spatial geometry and actor blocking${actorSummary ? ` (${actorSummary})` : ''}, render as cinematic film keyframe`;

        const latestCanvas = useAppStore.getState().getActiveCanvas();
        const existingLinked =
          pin.linkedNodeId && latestCanvas?.nodes.some((n) => n.id === pin.linkedNodeId)
            ? pin.linkedNodeId
            : undefined;

        let linkedNodeId = existingLinked;
        if (existingLinked) {
          updateNode(existingLinked, {
            label: `${pin.label} · 3D`,
            status: 'completed',
            inputAssets: [assetRef],
            outputAssets: [assetRef],
            prompt: promptText,
          });
          updatedCount += 1;
        } else {
          const created = addNode('image', {
            connectFromId: effectiveNodeId,
            position: { x: originPos.x + 480, y: originPos.y + i * 250 },
            data: {
              label: `${pin.label} · 3D`,
              status: 'completed',
              mode: 'image-to-image',
              inputAssets: [assetRef],
              outputAssets: [assetRef],
              prompt: promptText,
            },
          });
          linkedNodeId = created?.id;
          createdCount += 1;
        }

        updatedCameras.push({
          ...pin,
          linkedNodeId,
          lastCaptureUrl: undefined,
          lastCapturePath: uploaded.relativePath,
        });
        newSnapshots.push({
          id: `snap-${pin.id}-${Date.now().toString(36)}`,
          cameraId: pin.id,
          label: pin.label,
          assetPath: uploaded.relativePath,
          createdAt: new Date().toISOString(),
        });
      }

      const lastSnapAsset = newSnapshots[0]?.assetPath;
      const latestStage = lastCommittedRef.current;
      const syncedById = new Map(updatedCameras.map((c) => [c.id, c]));
      const mergedCameras = latestStage.cameras.map((cam) => {
        const synced = syncedById.get(cam.id);
        return synced
          ? {
              ...cam,
              linkedNodeId: synced.linkedNodeId,
              lastCaptureUrl: undefined,
              lastCapturePath: synced.lastCapturePath,
            }
          : cam;
      });
      patchStage(
        {
          cameras: syncedById.size > 0 ? mergedCameras : latestStage.cameras,
          snapshots: [...newSnapshots, ...(latestStage.snapshots ?? [])].slice(0, 24),
        },
        {
          extraData: {
            status: 'completed',
            ...(lastSnapAsset
              ? {
                  outputAssets: [
                    {
                      id: `snap-${Date.now()}`,
                      relativePath: lastSnapAsset,
                      kind: 'image',
                      name: '3D Stage Capture',
                      createdAt: new Date().toISOString(),
                    },
                  ],
                }
              : {}),
          },
        },
      );
      await refreshProjectAssets(project.id);
      pushToast(
        isZh
          ? `已批量同步 ${updatedCameras.length} 个机位（新建 ${createdCount} / 刷新 ${updatedCount}）`
          : `Synced ${updatedCameras.length} cameras (${createdCount} new, ${updatedCount} updated)`,
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSyncingAll(false);
    }
  };

  const handlePreviewABMove = async () => {
    if (!viewportRef.current || !startCamera || !endCamera || previewingMove) return;
    setPreviewingMove(true);
    try {
      const startFov =
        startCamera.focalLengthMm !== undefined
          ? focalLengthToFov(startCamera.focalLengthMm)
          : (startCamera.fov ?? 45);
      const endFov =
        endCamera.focalLengthMm !== undefined
          ? focalLengthToFov(endCamera.focalLengthMm)
          : (endCamera.fov ?? 45);
      viewportRef.current.setCameraPose(
        { position: startCamera.position, target: startCamera.target, fov: startFov },
        false,
      );
      await nextAnimationFrame();
      viewportRef.current.setCameraPose(
        { position: endCamera.position, target: endCamera.target, fov: endFov },
        true,
      );
      await new Promise((r) => window.setTimeout(r, 600));
    } finally {
      setPreviewingMove(false);
    }
  };

  const handleRecordABMove = async () => {
    if (!project) {
      pushToast(isZh ? '请先打开一个项目' : 'Open a project first', 'warning');
      return;
    }
    if (!viewportRef.current || !startCamera || !endCamera || recordingMove) return;
    setRecordingMove(true);
    try {
      const startFov =
        startCamera.focalLengthMm !== undefined
          ? focalLengthToFov(startCamera.focalLengthMm)
          : (startCamera.fov ?? 45);
      const endFov =
        endCamera.focalLengthMm !== undefined
          ? focalLengthToFov(endCamera.focalLengthMm)
          : (endCamera.fov ?? 45);

      // A and B define the motion. Keep the active viewfinder's framing for the whole clip.
      const aspectRatio = activeCamera?.aspectRatio ?? '16:9';
      const recorded = await viewportRef.current.recordCameraMove(
        { position: startCamera.position, target: startCamera.target, fov: startFov },
        { position: endCamera.position, target: endCamera.target, fov: endFov },
        aspectRatio,
        2800,
      );
      if (!recorded) {
        pushToast(
          isZh ? '当前浏览器不支持 Canvas 录制' : 'Canvas video recording unavailable',
          'error',
        );
        return;
      }

      const isMp4 = recorded.mimeType.includes('mp4');
      const file = new File(
        [recorded.blob],
        `stage3d-move-${Date.now()}.${isMp4 ? 'mp4' : 'webm'}`,
        { type: recorded.mimeType || 'video/webm' },
      );
      const asset = await api.uploadAsset(project.id, file, {
        category: 'video',
        role: 'reference',
        transcodeToMp4: true,
      });
      const videoRef: AssetRef = {
        id: asset.id,
        kind: 'video',
        category: 'video',
        role: 'reference',
        relativePath: asset.relativePath,
        url: asset.url,
        name: asset.name,
        mimeType: asset.mimeType,
        createdAt: asset.createdAt || new Date().toISOString(),
      };

      const originPos = getStageNodePos();
      const blockingNode = addNode('video', {
        connectFromId: effectiveNodeId,
        position: { x: originPos.x + 480, y: originPos.y + 40 },
        data: {
          label: isZh
            ? `3D 运镜白模 · ${startCamera.label} → ${endCamera.label}`
            : `3D Blocking Move · ${startCamera.label} → ${endCamera.label}`,
          status: 'completed',
          aspectRatio,
          durationSec: 3,
          outputAssets: [videoRef],
          prompt: isZh
            ? `3D 白模运镜参考：${startCamera.label} → ${endCamera.label}`
            : `3D blocking camera move reference: ${startCamera.label} -> ${endCamera.label}`,
        },
      });
      addNode('video', {
        connectFromId: blockingNode?.id ?? effectiveNodeId,
        position: { x: originPos.x + 900, y: originPos.y + 40 },
        data: {
          label: isZh
            ? `AI 白模视频重绘 · ${startCamera.label} → ${endCamera.label}`
            : `AI V2V Restyle · ${startCamera.label} → ${endCamera.label}`,
          model: 'opendesign:happywan',
          mode: 'video-to-video',
          aspectRatio,
          resolution: '720p',
          durationSec: 5,
          prompt: isZh
            ? '严格跟随上游 3D 白模参考视频的镜头推轨与空间构图，重绘为电影级写实质感画面，保留建筑结构与人物相对站位'
            : 'Follow the exact camera trajectory and spatial framing of the upstream 3D whitebox video, restyle into photorealistic cinema lighting',
        },
      });

      await refreshProjectAssets(project.id);
      pushToast(
        isZh
          ? '已录制 3D 运镜白模并自动连线 AI 重绘视频节点'
          : 'Recorded 3D camera move and wired AI V2V Restyle VideoNode',
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setRecordingMove(false);
    }
  };

  // Filtered scene hierarchy
  const q = hierarchySearch.trim().toLowerCase();
  const filteredActors = stage.actors.filter(
    (a) => !q || a.label.toLowerCase().includes(q),
  );
  const filteredProps = (stage.props ?? []).filter(
    (p) => !q || p.label.toLowerCase().includes(q) || p.kind.toLowerCase().includes(q),
  );
  const filteredCameras = stage.cameras.filter(
    (c) => !q || c.label.toLowerCase().includes(q),
  );

  const railItems: Array<{
    id: LeftRailTab;
    zh: string;
    en: string;
    icon: React.ReactNode;
    count?: number;
  }> = [
    { id: 'scene', zh: '场景', en: 'Scene', icon: <RiStackLine size={16} aria-hidden="true" /> },
    {
      id: 'actors',
      zh: '角色',
      en: 'Actors',
      icon: <RiGroupLine size={16} aria-hidden="true" />,
      count: stage.actors.length,
    },
    {
      id: 'cameras',
      zh: '机位',
      en: 'Cams',
      icon: <RiCameraLine size={16} aria-hidden="true" />,
      count: stage.cameras.length,
    },
    {
      id: 'props',
      zh: '白模',
      en: 'Props',
      icon: <RiBox3Line size={16} aria-hidden="true" />,
      count: (stage.props ?? []).length,
    },
    { id: 'lighting', zh: '灯光', en: 'Light', icon: <RiSunLine size={16} aria-hidden="true" /> },
    {
      id: 'snapshots',
      zh: '画廊',
      en: 'Snaps',
      icon: <RiImageLine size={16} aria-hidden="true" />,
      count: (stage.snapshots ?? []).length,
    },
  ];

  const busyAny = capturing || syncingAll || recordingMove;

  return (
    <div className="otv-d3d-shell" data-testid="director-3d-workbench">
      <LazyStyle id="director3d" css={director3dCss} />
      {/* Top Header */}
      <header
        className="otv-d3d-header"
        style={headerInsetStyle}
        data-window-inset={Boolean(windowInsets?.paddingLeft || windowInsets?.paddingRight) || undefined}
      >
        <div className="otv-d3d-header-left">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={closeModal}
            aria-label={isZh ? '关闭 3D 导演台' : 'Close 3D Director'}
            title={isZh ? '关闭 (Esc)' : 'Close (Esc)'}
            icon={<RiCloseLine size={16} aria-hidden="true" />}
          />
          <div className="otv-d3d-title-wrap">
            <span className="otv-d3d-brand-dot">
              <DirectorChairIcon size={14} />
            </span>
            <span className="otv-d3d-title">
              {isZh ? '3D 导演台' : '3D Director Desk'}
            </span>
            {stageNode?.data.label && (
              <Badge variant="neutral" size="sm">
                {stageNode.data.label}
              </Badge>
            )}
          </div>
          <div className="otv-d3d-divider-v" />
          <Button
            type="button"
            variant="ghost"
            className="otv-editor-toggle"
            aria-expanded={leftOpen}
            size="sm"
            onClick={() => setLeftOpen((v) => !v)}
            aria-label={isZh ? '切换左侧资源栏' : 'Toggle left panel'}
            title={isZh ? '展开/收起左侧资源栏' : 'Toggle left panel'}
            icon={<RiLayoutLeftLine size={15} aria-hidden="true" />}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            aria-label={isZh ? '撤销' : 'Undo'}
            title={isZh ? '撤销 (Ctrl/Cmd+Z)' : 'Undo (Ctrl/Cmd+Z)'}
            icon={<RiArrowGoBackLine size={15} aria-hidden="true" />}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={redoStack.length === 0}
            onClick={handleRedo}
            aria-label={isZh ? '重做' : 'Redo'}
            title={isZh ? '重做 (Ctrl/Cmd+Shift+Z)' : 'Redo'}
            icon={<RiArrowGoForwardLine size={15} aria-hidden="true" />}
          />
        </div>

        {/* Center View Mode Switcher */}
        <div className="otv-d3d-header-center">
          <Tabs
            variant="text"
            size="mini"
            value={viewMode}
            onValueChange={(value) => setViewMode(value as DirectorViewMode)}
          >
            <TabsList className="otv-d3d-segmented" aria-label={isZh ? '视口模式' : 'View mode'}>
              <TabsTrigger
                value="director"
                className={cn('otv-d3d-seg-btn', viewMode === 'director' && 'active')}
                data-testid="d3d-mode-director"
              >
                <RiFocusMode size={12} aria-hidden="true" />
                <span>{isZh ? '导演视角' : 'Director View'}</span>
              </TabsTrigger>
              <TabsTrigger
                value="camera"
                className={cn('otv-d3d-seg-btn', viewMode === 'camera' && 'active')}
                data-testid="d3d-mode-camera"
              >
                <RiCameraLensLine size={12} aria-hidden="true" />
                <span>{isZh ? '机位视角' : 'Camera View'}</span>
              </TabsTrigger>
            </TabsList>
          </Tabs>
          {viewMode === 'camera' && (
            <SelectDropdown
              variant="ghost"
              className="otv-editor-toggle"
              size="xs"
              value={activeCamera?.id ?? ''}
              ariaLabel={isZh ? '切换当前机位' : 'Active camera'}
              onValueChange={(val) => {
                patchStage({ activeCameraId: val }, { recordUndo: false });
                setSelectedEntity({ kind: 'camera', id: val });
              }}
              options={stage.cameras.map((c) => ({ value: c.id, label: c.label }))}
            />
          )}
        </div>

        {/* Right Canvas Export CTAs */}
        <div className="otv-d3d-header-right">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busyAny || !project}
            onClick={() => void handleSyncAllCameras()}
            icon={
              syncingAll ? (
                <RiLoader4Line size={13} className="otv-spin" aria-hidden="true" />
              ) : (
                <RiNodeTree size={13} aria-hidden="true" />
              )
            }
          >
            <span>{isZh ? '批量同步全部机位' : 'Sync All Cams'}</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busyAny || !project || stage.cameras.length < 2}
            onClick={() => void handleRecordABMove()}
            icon={
              recordingMove ? (
                <RiLoader4Line size={13} className="otv-spin" aria-hidden="true" />
              ) : (
                <RiFilmLine size={13} aria-hidden="true" />
              )
            }
          >
            <span>{recordingMove ? (isZh ? '录制中...' : 'Recording...') : isZh ? '录制 A→B 运镜' : 'Record A→B'}</span>
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={busyAny || !project}
            onClick={() => void handleCaptureCurrentViewToCanvas()}
            data-testid="d3d-capture-to-canvas-btn"
            icon={
              capturing ? (
                <RiLoader4Line size={13} className="otv-spin" aria-hidden="true" />
              ) : (
                <RiScreenshot2Line size={13} aria-hidden="true" />
              )
            }
          >
            <span>{isZh ? '截取当前视角 → 画布' : 'Capture → Canvas'}</span>
          </Button>
        </div>
      </header>

      {/* Main 3-Column Body */}
      <div className="otv-d3d-body">
        {/* Far-Left Vertical Icon Rail */}
        <nav className="otv-d3d-rail" aria-label={isZh ? '导演台工具栏' : 'Director tools'}>
          {railItems.map((item) => {
            const active = leftOpen && leftTab === item.id;
            return (
              <Button
                key={item.id}
                type="button"
                variant="plain"
                className={cn('otv-d3d-rail-btn', active && 'active')}
                onClick={() => {
                  if (leftOpen && leftTab === item.id) {
                    setLeftOpen(false);
                  } else {
                    setLeftTab(item.id);
                    setLeftOpen(true);
                  }
                }}
                title={isZh ? item.zh : item.en}
              >
                <span className="otv-d3d-rail-icon">{item.icon}</span>
                <span className="otv-d3d-rail-label">{isZh ? item.zh : item.en}</span>
              </Button>
            );
          })}
        </nav>

        {/* Left Drawer */}
        {leftOpen && (
          <aside className="otv-d3d-left-drawer">
            {/* TAB: SCENE HIERARCHY */}
            {leftTab === 'scene' && (
              <div className="otv-d3d-panel-scroll">
                <div className="otv-d3d-panel-header">
                  <span>{isZh ? '场景层级树' : 'Scene Hierarchy'}</span>
                  <Badge variant="neutral" size="sm">
                    {stage.actors.length + (stage.props ?? []).length + stage.cameras.length}
                  </Badge>
                </div>

                <Input
                  type="text"
                  size="default"
                  prefix={<RiSearchLine size={13} aria-hidden="true" />}
                  value={hierarchySearch}
                  onChange={(e) => setHierarchySearch(e.target.value)}
                  placeholder={isZh ? '搜索角色、道具或机位…' : 'Search actors, props, cameras…'}
                  aria-label={isZh ? '搜索角色、道具或机位' : 'Search actors, props, cameras'}
                />

                {/* Actors Group */}
                <div className="otv-d3d-tree-group">
                  <div className="otv-d3d-tree-group-title">
                    <span>{isZh ? '角色' : 'Actors'} ({filteredActors.length})</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={handleAddActor}
                      aria-label={isZh ? '新增角色' : 'Add actor'}
                      icon={<RiAddLine size={12} aria-hidden="true" />}
                    />
                  </div>
                  {filteredActors.map((actor) => {
                    const isSel =
                      selectedEntity?.kind === 'actor' && selectedEntity.id === actor.id;
                    return (
                      <div
                        key={actor.id}
                        className={cn('otv-d3d-tree-row', isSel && 'active')}
                      >
                        <Button
                          type="button"
                          variant="plain"
                          className="otv-d3d-tree-select"
                          onClick={() => {
                            setSelectedEntity({ kind: 'actor', id: actor.id });
                            viewportRef.current?.focusObject(actor.position);
                          }}
                        >
                          <svg viewBox="0 0 12 12" className="otv-d3d-dot-svg" aria-hidden="true">
                            <circle cx="6" cy="6" r="5" fill={actor.color} />
                          </svg>
                          <span className="otv-d3d-tree-label">{actor.label}</span>
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() =>
                            handleUpdateActor(actor.id, {
                              visible: actor.visible === false,
                            })
                          }
                          aria-label={isZh ? '显示/隐藏' : 'Toggle visibility'}
                          icon={
                            actor.visible === false ? (
                              <RiEyeOffLine size={12} aria-hidden="true" />
                            ) : (
                              <RiEyeLine size={12} aria-hidden="true" />
                            )
                          }
                        />
                        {stage.actors.length > 1 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => handleDeleteActor(actor.id)}
                            aria-label={isZh ? '删除' : 'Delete'}
                            icon={<RiDeleteBinLine size={12} aria-hidden="true" />}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Props Group */}
                <div className="otv-d3d-tree-group">
                  <div className="otv-d3d-tree-group-title">
                    <span>{isZh ? '道具与白模' : 'Props & Sets'} ({filteredProps.length})</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => setLeftTab('props')}
                      aria-label={isZh ? '添加道具' : 'Add prop'}
                      icon={<RiAddLine size={12} aria-hidden="true" />}
                    />
                  </div>
                  {filteredProps.length === 0 ? (
                    <div className="otv-d3d-muted-note">
                      {isZh ? '暂无自建白模道具，可在「白模」页添加' : 'No props yet — add in Props tab'}
                    </div>
                  ) : (
                    filteredProps.map((prop) => {
                      const isSel =
                        selectedEntity?.kind === 'prop' && selectedEntity.id === prop.id;
                      return (
                        <div
                          key={prop.id}
                          className={cn('otv-d3d-tree-row', isSel && 'active')}
                        >
                          <Button
                            type="button"
                            variant="plain"
                            className="otv-d3d-tree-select"
                            onClick={() => {
                              setSelectedEntity({ kind: 'prop', id: prop.id });
                              viewportRef.current?.focusObject(prop.position);
                            }}
                          >
                            <RiBox3Line size={12} aria-hidden="true" />
                            <span className="otv-d3d-tree-label">{prop.label}</span>
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() =>
                              handleUpdateProp(prop.id, {
                                visible: prop.visible === false,
                              })
                            }
                            aria-label={isZh ? '显示/隐藏' : 'Toggle visibility'}
                            icon={
                              prop.visible === false ? (
                                <RiEyeOffLine size={12} aria-hidden="true" />
                              ) : (
                                <RiEyeLine size={12} aria-hidden="true" />
                              )
                            }
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => handleDuplicateProp(prop)}
                            aria-label={isZh ? '复制' : 'Duplicate'}
                            icon={<DuplicateIcon size={12} aria-hidden="true" />}
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => handleDeleteProp(prop.id)}
                            aria-label={isZh ? '删除' : 'Delete'}
                            icon={<RiDeleteBinLine size={12} aria-hidden="true" />}
                          />
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Cameras Group */}
                <div className="otv-d3d-tree-group">
                  <div className="otv-d3d-tree-group-title">
                    <span>{isZh ? '机位' : 'Cameras'} ({filteredCameras.length})</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={handleAddCameraFromView}
                      aria-label={isZh ? '存当前视角为机位' : 'Pin current view'}
                      icon={<RiAddLine size={12} aria-hidden="true" />}
                    />
                  </div>
                  {filteredCameras.map((cam) => {
                    const isSel =
                      selectedEntity?.kind === 'camera' && selectedEntity.id === cam.id;
                    const isAct = stage.activeCameraId === cam.id;
                    return (
                      <div
                        key={cam.id}
                        className={cn('otv-d3d-tree-row', isSel && 'active')}
                      >
                        <Button
                          type="button"
                          variant="plain"
                          className="otv-d3d-tree-select"
                          onClick={() => {
                            patchStage({ activeCameraId: cam.id }, { recordUndo: false });
                            setSelectedEntity({ kind: 'camera', id: cam.id });
                          }}
                        >
                          <RiCameraLine size={12} aria-hidden="true" />
                          <span className="otv-d3d-tree-label">{cam.label}</span>
                          {isAct && (
                            <Badge variant="info" size="sm">
                              {isZh ? '当前' : 'Act'}
                            </Badge>
                          )}
                        </Button>
                        {stage.cameras.length > 1 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => handleDeleteCamera(cam.id)}
                            aria-label={isZh ? '删除机位' : 'Delete camera'}
                            icon={<RiDeleteBinLine size={12} aria-hidden="true" />}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB: ACTORS & FORMATIONS */}
            {leftTab === 'actors' && (
              <div className="otv-d3d-panel-scroll">
                <div className="otv-d3d-panel-header">
                  <span>{isZh ? '角色与站位队形' : 'Actors & Formations'}</span>
                  <Button
                    type="button"
                    variant="primary"
                    size="xs"
                    icon={<RiUserAddLine size={12} aria-hidden="true" />}
                    onClick={handleAddActor}
                  >
                    {isZh ? '添加角色' : 'Add'}
                  </Button>
                </div>

                <div className="otv-d3d-section-label">
                  {isZh ? '一键戏剧站位' : 'Dramatic Formations'}
                </div>
                <div className="otv-d3d-grid-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={() => handleApplyFormation('dialogue')}
                  >
                    {isZh ? '正反打对话' : 'OTS Dialogue'}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={() => handleApplyFormation('chase')}
                  >
                    {isZh ? '前后追逐' : 'Chase'}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={() => handleApplyFormation('standoff')}
                  >
                    {isZh ? '双人对峙' : 'Standoff'}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={() => handleApplyFormation('trio')}
                  >
                    {isZh ? '三人围合' : 'Trio Circle'}
                  </Button>
                </div>

                <div className="otv-d3d-section-label">
                  {isZh ? '场上角色列表' : 'Stage Actors'}
                </div>
                <div className="otv-d3d-card-list">
                  {stage.actors.map((actor) => {
                    const isSel =
                      selectedEntity?.kind === 'actor' && selectedEntity.id === actor.id;
                    const poseSpec = POSE_PRESETS[actor.posePreset ?? 'idle'] ?? POSE_PRESETS.idle;
                    return (
                      <Button
                        key={actor.id}
                        type="button"
                        variant="plain"
                        className={cn('otv-d3d-item-card', isSel && 'active')}
                        onClick={() => {
                          setSelectedEntity({ kind: 'actor', id: actor.id });
                          viewportRef.current?.focusObject(actor.position);
                        }}
                      >
                        <svg viewBox="0 0 16 16" className="otv-d3d-swatch-svg" aria-hidden="true">
                          <circle cx="8" cy="8" r="7" fill={actor.color} />
                        </svg>
                        <div className="otv-d3d-item-card-meta">
                          <span className="otv-d3d-item-card-title">{actor.label}</span>
                          <span className="otv-d3d-item-card-sub">
                            {isZh ? poseSpec.labelZh : poseSpec.labelEn} ·{' '}
                            {`${actor.position[0].toFixed(1)}, ${actor.position[2].toFixed(1)}`}
                          </span>
                        </div>
                      </Button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB: CAMERAS & A->B MOVE */}
            {leftTab === 'cameras' && (
              <div className="otv-d3d-panel-scroll">
                <div className="otv-d3d-panel-header">
                  <span>{isZh ? '机位与镜头组' : 'Cameras & Lenses'}</span>
                  <Button
                    type="button"
                    variant="primary"
                    size="xs"
                    icon={<RiAddLine size={12} aria-hidden="true" />}
                    onClick={handleAddCameraFromView}
                  >
                    {isZh ? '存当前视角' : 'Pin View'}
                  </Button>
                </div>

                <div className="otv-d3d-card-list">
                  {stage.cameras.map((cam) => {
                    const isAct = cam.id === activeCamera?.id;
                    const isStart = cam.id === startCamera?.id;
                    const isEnd = cam.id === endCamera?.id;
                    const focalMm =
                      cam.focalLengthMm ?? fovToFocalLength(cam.fov ?? 45);
                    return (
                      <Button
                        key={cam.id}
                        type="button"
                        variant="plain"
                        className={cn('otv-d3d-item-card', isAct && 'active')}
                        onClick={() => {
                          patchStage({ activeCameraId: cam.id }, { recordUndo: false });
                          setSelectedEntity({ kind: 'camera', id: cam.id });
                          setViewMode('camera');
                        }}
                      >
                        <RiCameraLine size={15} aria-hidden="true" />
                        <div className="otv-d3d-item-card-meta">
                          <span className="otv-d3d-item-card-title">{cam.label}</span>
                          <span className="otv-d3d-item-card-sub">
                            {focalMm}mm · {cam.aspectRatio ?? '16:9'}
                          </span>
                        </div>
                        {(isStart || isEnd) && (
                          <Badge variant={isStart ? 'info' : 'warning'} size="sm">
                            {isStart && isEnd ? 'A/B' : isStart ? 'A' : 'B'}
                          </Badge>
                        )}
                      </Button>
                    );
                  })}
                </div>

                <div className="otv-d3d-section-label">
                  {isZh ? '快捷焦段预设' : 'Quick Focal Presets'}
                </div>
                <div className="otv-d3d-grid-2">
                  {SHOT_PRESETS.map((preset) => (
                    <Button
                      key={preset.id}
                      type="button"
                      variant="secondary"
                      size="xs"
                      onClick={() => {
                        if (!activeCamera) return;
                        handleUpdateCamera(activeCamera.id, {
                          focalLengthMm: preset.focalLengthMm,
                          fov: focalLengthToFov(preset.focalLengthMm),
                          shotPreset: preset.id,
                        });
                        setViewMode('camera');
                      }}
                    >
                      {isZh ? preset.labelZh : preset.labelEn}
                    </Button>
                  ))}
                </div>

                <div className="otv-d3d-section-label">
                  {isZh ? 'A → B 运镜轨迹' : 'A → B Camera Move'}
                </div>
                <div className="otv-d3d-ab-row">
                  <SelectDropdown
                    variant="ghost"
                    className="otv-editor-toggle"
                    size="xs"
                    style={{ flex: 1, minWidth: 0 }}
                    value={startCamera?.id ?? ''}
                    ariaLabel={isZh ? '运镜起点 A' : 'Start Camera A'}
                    onValueChange={(val) => patchStage({ startCameraId: val })}
                    options={stage.cameras.map((c) => ({ value: c.id, label: c.label }))}
                  />
                  <span>→</span>
                  <SelectDropdown
                    variant="ghost"
                    className="otv-editor-toggle"
                    size="xs"
                    style={{ flex: 1, minWidth: 0 }}
                    value={endCamera?.id ?? ''}
                    ariaLabel={isZh ? '运镜终点 B' : 'End Camera B'}
                    onValueChange={(val) => patchStage({ endCameraId: val })}
                    options={stage.cameras.map((c) => ({ value: c.id, label: c.label }))}
                  />
                </div>
                <div className="otv-d3d-grid-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    disabled={previewingMove || stage.cameras.length < 2}
                    onClick={() => void handlePreviewABMove()}
                    icon={<RiVidiconLine size={12} aria-hidden="true" />}
                  >
                    {isZh ? 'A→B 预演' : 'Preview A→B'}
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="xs"
                    disabled={recordingMove || !project || stage.cameras.length < 2}
                    onClick={() => void handleRecordABMove()}
                    icon={<RiFilmLine size={12} aria-hidden="true" />}
                  >
                    {isZh ? '录制白模视频' : 'Record MP4'}
                  </Button>
                </div>
              </div>
            )}

            {/* TAB: PROPS & SCULTA 3D */}
            {leftTab === 'props' && (
              <div className="otv-d3d-panel-scroll">
                <div className="otv-d3d-panel-header">
                  <span>{isZh ? '道具与白模资产' : 'Props & 3D Sets'}</span>
                </div>

                <div className="otv-d3d-section-label">
                  {isZh ? '基础建筑与道具白模' : 'Procedural Studio Props'}
                </div>
                <div className="otv-d3d-grid-2">
                  {PROP_CATALOG.map((item) => (
                    <Button
                      key={item.kind}
                      type="button"
                      variant="secondary"
                      size="xs"
                      icon={<RiAddLine size={11} aria-hidden="true" />}
                      onClick={() => handleAddProp(item.kind)}
                    >
                      {isZh ? item.labelZh : item.labelEn}
                    </Button>
                  ))}
                </div>

                <div className="otv-d3d-section-label">
                  {isZh ? '导入本地 3D 模型 (.glb/.gltf/.obj)' : 'Import Local 3D (.glb/.gltf/.obj)'}
                </div>
                <input
                  ref={modelFileInputRef}
                  type="file"
                  accept=".glb,.gltf,.obj"
                  className="otv-d3d-hidden-input"
                  onChange={(e) => void handleUploadModelFile(e)}
                />
                <div className="otv-d3d-grid-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    disabled={uploadingModel || !project}
                    onClick={() => modelFileInputRef.current?.click()}
                    icon={
                      uploadingModel ? (
                        <RiLoader4Line size={12} className="otv-spin" aria-hidden="true" />
                      ) : (
                        <RiUpload2Line size={12} aria-hidden="true" />
                      )
                    }
                  >
                    {isZh ? '上传 GLB / OBJ' : 'Upload GLB/OBJ'}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      trackUiClick('director_3d', 'open_sculta', {
                        work_id: project?.id,
                      });
                      openModal('sculta-3d', stage.glbRelativePath);
                    }}
                    icon={<RiCodeSSlashLine size={12} aria-hidden="true" />}
                  >
                    {isZh ? '建模代码' : 'Modeling Code'}
                  </Button>
                </div>

                <div className="otv-d3d-section-label">
                  {isZh ? '3D 场景预设' : '3D Set Presets'}
                </div>
                <div className="otv-d3d-card-list">
                  {presets.map((preset) => {
                    const isBuilding = buildingPresetId === preset.id;
                    const isCurrent = stage.presetId === preset.id && Boolean(stage.glbRelativePath);
                    return (
                      <Button
                        key={preset.id}
                        type="button"
                        variant="plain"
                        className={cn('otv-d3d-item-card', isCurrent && 'active')}
                        disabled={Boolean(buildingPresetId) || !project}
                        onClick={() => void handleBuildScultaPreset(preset)}
                      >
                        {isBuilding ? (
                          <RiLoader4Line size={14} className="otv-spin" aria-hidden="true" />
                        ) : (
                          <RiSparkling2Line size={14} aria-hidden="true" />
                        )}
                        <div className="otv-d3d-item-card-meta">
                          <span className="otv-d3d-item-card-title">
                            {isZh ? preset.name : preset.nameEn}
                          </span>
                          <span className="otv-d3d-item-card-sub">{preset.id}</span>
                        </div>
                        {isCurrent && <RiCheckLine size={13} aria-hidden="true" />}
                      </Button>
                    );
                  })}
                </div>

                {meshStats.meshes > 0 && (
                  <div className="otv-d3d-muted-note">
                    {`${meshStats.meshes} meshes · ${meshStats.triangles.toLocaleString()} tris`}
                  </div>
                )}
              </div>
            )}

            {/* TAB: LIGHTING & ENVIRONMENT */}
            {leftTab === 'lighting' && (
              <div className="otv-d3d-panel-scroll">
                <div className="otv-d3d-panel-header">
                  <span>{isZh ? '灯光与片场环境' : 'Lighting & Environment'}</span>
                </div>

                <div className="otv-d3d-section-label">
                  {isZh ? '电影布光氛围' : 'Lighting Mood'}
                </div>
                <div className="otv-d3d-card-list">
                  {LIGHTING_OPTIONS.map((opt) => (
                    <Button
                      key={opt.id}
                      type="button"
                      variant="plain"
                      className={cn(
                        'otv-d3d-item-card',
                        stage.lightingPreset === opt.id && 'active',
                      )}
                      onClick={() => patchStage({ lightingPreset: opt.id })}
                    >
                      <RiSunLine size={14} aria-hidden="true" />
                      <span className="otv-d3d-item-card-title">
                        {isZh ? opt.zh : opt.en}
                      </span>
                      {stage.lightingPreset === opt.id && (
                        <RiCheckLine size={13} aria-hidden="true" />
                      )}
                    </Button>
                  ))}
                </div>

                <div className="otv-d3d-slider-field">
                  <div className="otv-d3d-slider-head">
                    <span>{isZh ? '主光方向角' : 'Key Light Angle'}</span>
                    <span className="otv-d3d-mono">{Math.round(stage.keyLightAngle ?? 42)}°</span>
                  </div>
                  <Slider
                    label="Key light angle"
                    min={0}
                    max={360}
                    step={5}
                    value={stage.keyLightAngle ?? 42}
                    onPreview={(v) => patchStage({ keyLightAngle: v }, { recordUndo: false })}
                    onCommit={(v) => patchStage({ keyLightAngle: v })}
                  />
                </div>

                <div className="otv-d3d-slider-field">
                  <div className="otv-d3d-slider-head">
                    <span>{isZh ? '环境补光强度' : 'Ambient Fill'}</span>
                    <span className="otv-d3d-mono">{(stage.ambientIntensity ?? 1).toFixed(2)}</span>
                  </div>
                  <Slider
                    label="Ambient light intensity"
                    min={0.2}
                    max={2.0}
                    step={0.05}
                    value={stage.ambientIntensity ?? 1}
                    onPreview={(v) => patchStage({ ambientIntensity: v }, { recordUndo: false })}
                    onCommit={(v) => patchStage({ ambientIntensity: v })}
                  />
                </div>

                <div className="otv-d3d-grid-2">
                  <Button
                    type="button"
                    variant="ghost"
                    className="otv-editor-toggle"
                    data-active={stage.showGrid !== false}
                    size="xs"
                    icon={<RiGridLine size={12} aria-hidden="true" />}
                    onClick={() => patchStage({ showGrid: stage.showGrid === false })}
                  >
                    {stage.showGrid !== false
                      ? isZh ? '隐藏地面网格' : 'Hide Grid'
                      : isZh ? '显示地面网格' : 'Show Grid'}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="otv-editor-toggle"
                    data-active={showRuleOfThirds}
                    size="xs"
                    onClick={() => setShowRuleOfThirds((v) => !v)}
                  >
                    {showRuleOfThirds
                      ? isZh ? '隐藏九宫格' : 'Hide Thirds'
                      : isZh ? '显示九宫格' : 'Show Thirds'}
                  </Button>
                </div>

                <div className="otv-d3d-section-label">
                  {isZh ? '360° 全景环境背景图' : '360° Equirectangular Backdrop'}
                </div>
                <input
                  ref={backdropFileInputRef}
                  type="file"
                  accept="image/*"
                  className="otv-d3d-hidden-input"
                  onChange={(e) => void handleUploadBackdrop(e)}
                />
                <div className="otv-d3d-grid-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    disabled={uploadingBackdrop || !project}
                    onClick={() => backdropFileInputRef.current?.click()}
                    icon={
                      uploadingBackdrop ? (
                        <RiLoader4Line size={12} className="otv-spin" aria-hidden="true" />
                      ) : (
                        <RiUpload2Line size={12} aria-hidden="true" />
                      )
                    }
                  >
                    {isZh ? '上传全景图' : 'Upload 360°'}
                  </Button>
                  {stage.backdropImagePath && (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => patchStage({ backdropImagePath: undefined })}
                      icon={<RiDeleteBinLine size={12} aria-hidden="true" />}
                    >
                      {isZh ? '清除背景' : 'Clear'}
                    </Button>
                  )}
                </div>
              </div>
            )}

            {/* TAB: SNAPSHOT GALLERY */}
            {leftTab === 'snapshots' && (
              <div className="otv-d3d-panel-scroll">
                <div className="otv-d3d-panel-header">
                  <span>{isZh ? '机位截图画廊' : 'Snapshot Gallery'}</span>
                  <Badge variant="neutral" size="sm">
                    {(stage.snapshots ?? []).length}
                  </Badge>
                </div>

                {(stage.snapshots ?? []).length === 0 ? (
                  <div className="otv-d3d-muted-note">
                    {isZh
                      ? '点击右上角「截取当前视角 → 画布」后，抓帧历史将保存在这里。'
                      : 'Captured frames will appear here for quick reuse.'}
                  </div>
                ) : (
                  <div className="otv-d3d-snap-grid">
                    {(stage.snapshots ?? []).map((snap) => {
                      const url = resolveAssetUrl(snap.assetPath);
                      return (
                        <div key={snap.id} className="otv-d3d-snap-card">
                          {url && (
                            <Button
                              type="button"
                              variant="plain"
                              className="otv-d3d-snap-thumb-btn"
                              onClick={() =>
                                openMediaLightbox({
                                  kind: 'image',
                                  url,
                                  title: snap.label,
                                })
                              }
                            >
                              <img src={url} alt={snap.label} className="otv-d3d-snap-img" />
                            </Button>
                          )}
                          <div className="otv-d3d-snap-meta">
                            <span className="otv-d3d-snap-label">{snap.label}</span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              onClick={() => {
                                const pos = getStageNodePos();
                                const ref: AssetRef = {
                                  id: snap.id,
                                  relativePath: snap.assetPath,
                                  kind: 'image',
                                  category: 'scene',
                                  role: 'reference',
                                  name: `${snap.label}.png`,
                                  createdAt: snap.createdAt,
                                };
                                addNode('image', {
                                  connectFromId: effectiveNodeId,
                                  position: { x: pos.x + 480, y: pos.y + 80 },
                                  data: {
                                    label: `${snap.label} · 3D`,
                                    status: 'completed',
                                    mode: 'image-to-image',
                                    inputAssets: [ref],
                                    outputAssets: [ref],
                                    prompt: isZh
                                      ? `基于 3D 片场机位「${snap.label}」构图，精绘为电影级关键帧`
                                      : `Render 3D stage "${snap.label}" framing as cinematic keyframe`,
                                  },
                                });
                                pushToast(
                                  isZh ? '已发送到画布' : 'Sent snapshot to canvas',
                                  'success',
                                );
                              }}
                              aria-label={isZh ? '发送到画布' : 'Send to canvas'}
                              title={isZh ? '发送到画布' : 'Send to canvas'}
                              icon={<RiSendPlane2Line size={11} aria-hidden="true" />}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </aside>
        )}

        {/* Center 3D Viewport + Floating Controls */}
        <main className="otv-d3d-center">
          <Director3DViewport
            ref={viewportRef}
            scultaUrl={scultaUrl}
            backdropUrl={backdropUrl}
            resolveAssetUrl={resolveAssetUrl}
            lightingPreset={stage.lightingPreset ?? 'studio'}
            keyLightAngle={stage.keyLightAngle ?? 42}
            ambientIntensity={stage.ambientIntensity ?? 1}
            showGrid={stage.showGrid !== false}
            showRuleOfThirds={showRuleOfThirds}
            viewMode={viewMode}
            transformMode={transformMode}
            actors={stage.actors}
            propsList={stage.props ?? []}
            cameras={stage.cameras}
            activeCameraId={activeCamera?.id}
            selectedEntity={selectedEntity}
            onSelectEntity={setSelectedEntity}
            onUpdateActorTransform={handleUpdateActorTransform}
            onUpdatePropTransform={handleUpdatePropTransform}
            onUpdateCameraPose={handleUpdateCameraPose}
            onLoadStats={setMeshStats}
            isZh={isZh}
          />

          {/* Bottom Floating Controls */}
          <div className="otv-d3d-bottom-dock">
            {/* Transform & Viewport Pill */}
            <div className="otv-d3d-float-pill">
              <Button
                type="button"
                variant="plain"
                size="xs"
                className={cn(
                  'otv-d3d-tool-pill-btn',
                  transformMode === 'translate' && 'active',
                )}
                onClick={() => setTransformMode('translate')}
                title={isZh ? '移动 (W)' : 'Move (W)'}
              >
                <RiDragMove2Line size={13} aria-hidden="true" />
                <span>W</span>
              </Button>
              <Button
                type="button"
                variant="plain"
                size="xs"
                className={cn(
                  'otv-d3d-tool-pill-btn',
                  transformMode === 'rotate' && 'active',
                )}
                onClick={() => setTransformMode('rotate')}
                title={isZh ? '旋转 (E)' : 'Rotate (E)'}
              >
                <RiResetRightLine size={13} aria-hidden="true" />
                <span>E</span>
              </Button>
              <Button
                type="button"
                variant="plain"
                size="xs"
                className={cn(
                  'otv-d3d-tool-pill-btn',
                  transformMode === 'scale' && 'active',
                )}
                onClick={() => setTransformMode('scale')}
                title={isZh ? '缩放 (R)' : 'Scale (R)'}
              >
                <RiExpandDiagonalLine size={13} aria-hidden="true" />
                <span>R</span>
              </Button>
              <div className="otv-d3d-divider-v" />
              <Button
                type="button"
                variant="plain"
                size="xs"
                className={cn(
                  'otv-d3d-tool-pill-btn',
                  stage.showGrid !== false && 'active',
                )}
                onClick={() => patchStage({ showGrid: stage.showGrid === false })}
                title={isZh ? '显示/隐藏地面网格' : 'Toggle Grid'}
              >
                <RiGridLine size={13} aria-hidden="true" />
                <span>{isZh ? '网格' : 'Grid'}</span>
              </Button>
              <Button
                type="button"
                variant="plain"
                size="xs"
                className={cn('otv-d3d-tool-pill-btn', showRuleOfThirds && 'active')}
                onClick={() => setShowRuleOfThirds((v) => !v)}
                title={isZh ? '机位九宫格参考线' : 'Rule of Thirds'}
              >
                <span>{isZh ? '九宫格' : 'Thirds'}</span>
              </Button>
              <div className="otv-d3d-divider-v" />
              <Button
                type="button"
                variant="plain"
                size="xs"
                className="otv-d3d-tool-pill-btn"
                disabled={busyAny || !project}
                onClick={() => void handleCaptureCurrentViewToCanvas()}
                title={isZh ? '截图到画布' : 'Capture to canvas'}
              >
                <RiScreenshot2Line size={13} aria-hidden="true" />
                <span>{isZh ? '截图' : 'Snap'}</span>
              </Button>
            </div>

            {/* AI Natural-Language Scene Prompt Bar */}
            <form
              className="otv-d3d-prompt-form"
              onSubmit={(e) => {
                e.preventDefault();
                handleBuildScenePrompt();
              }}
            >
              <Input
                type="text"
                size="large"
                className="otv-d3d-prompt-bar"
                prefix={<RiAiGenerate3dLine size={14} className="otv-d3d-prompt-icon" aria-hidden="true" />}
                suffix={(
                  <Button
                    type="submit"
                    variant="primary"
                    size="xs"
                    disabled={!scenePromptText.trim()}
                    icon={<RiAddLine size={12} aria-hidden="true" />}
                    data-testid="d3d-scene-prompt-submit"
                  >
                    <span>{isZh ? '搭建' : 'Build'}</span>
                  </Button>
                )}
                value={scenePromptText}
                onChange={(e) => setScenePromptText(e.target.value)}
                placeholder={
                  isZh
                    ? '描述想搭建的 3D 场景（如：赛博雨夜街头双人对峙低仰拍 / 古风亭台三人围合）…'
                    : 'Describe a 3D set (e.g. cyber neon street standoff low-angle, or interior desk dialogue)…'
                }
                aria-label={isZh ? '描述想搭建的 3D 场景' : 'Describe a 3D set'}
                data-testid="d3d-scene-prompt-input"
              />
            </form>
          </div>
        </main>

        {/* Right Inspector Panel */}
        <aside className="otv-d3d-inspector">
          {selectedActor && (
            <div className="otv-d3d-panel-scroll">
              <div className="otv-d3d-panel-header">
                <span>{selectedActor.label}</span>
                <Badge variant="info" size="sm">
                  {isZh ? '角色' : 'Actor'}
                </Badge>
              </div>

              <Tabs
                value={inspectorTab}
                onValueChange={(v) => setInspectorTab(v as 'props' | 'pose')}
                variant="capsule"
                size="small"
              >
                <TabsList className="otv-d3d-inspector-tabs">
                  <TabsTrigger value="props">{isZh ? '属性' : 'Transform'}</TabsTrigger>
                  <TabsTrigger value="pose">{isZh ? '姿势' : 'Pose'}</TabsTrigger>
                </TabsList>

                <TabsPanel value="props" className="otv-d3d-tab-panel">
                  <div className="otv-d3d-field">
                    <label className="otv-d3d-label">{isZh ? '名称' : 'Name'}</label>
                    <Input
                      type="text"
                      size="default"
                      aria-label={isZh ? '名称' : 'Name'}
                      value={selectedActor.label}
                      onChange={(e) =>
                        handleUpdateActor(selectedActor.id, { label: e.target.value })
                      }
                    />
                  </div>

                  {/* Position XYZ */}
                  <div className="otv-d3d-field">
                    <span className="otv-d3d-label">{isZh ? '位置 Position (m)' : 'Position (m)'}</span>
                    <div className="otv-d3d-xyz-grid">
                      {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                        <InputNumber
                          key={axis}
                          size="small"
                          controls={false}
                          step={0.1}
                          precision={2}
                          prefix={<span className="otv-d3d-xyz-tag">{axis}</span>}
                          inputClassName="otv-d3d-num-input"
                          aria-label={`${isZh ? '位置' : 'Position'} ${axis}`}
                          value={round2(selectedActor.position[idx])}
                          onValueChange={(val) => {
                            if (val === null || !Number.isFinite(val)) return;
                            const next: [number, number, number] = [...selectedActor.position];
                            next[idx] = val;
                            handleUpdateActor(selectedActor.id, { position: next });
                          }}
                        />
                      ))}
                    </div>
                  </div>

                  {/* Rotation Y Slider */}
                  <div className="otv-d3d-slider-field">
                    <div className="otv-d3d-slider-head">
                      <span>{isZh ? '朝向旋转 Yaw' : 'Facing Yaw'}</span>
                      <span className="otv-d3d-mono">
                        {radToDeg(selectedActor.rotation?.[1] ?? selectedActor.rotationY ?? 0)}°
                      </span>
                    </div>
                    <Slider
                      label="Actor facing yaw"
                      min={-180}
                      max={180}
                      step={5}
                      value={radToDeg(selectedActor.rotation?.[1] ?? selectedActor.rotationY ?? 0)}
                      onPreview={(deg) => {
                        const rad = degToRad(deg);
                        const prevRot = selectedActor.rotation ?? [0, rad, 0];
                        handleUpdateActor(selectedActor.id, {
                          rotationY: rad,
                          rotation: [prevRot[0], rad, prevRot[2]],
                        });
                      }}
                      onCommit={(deg) => {
                        const rad = degToRad(deg);
                        const prevRot = selectedActor.rotation ?? [0, rad, 0];
                        handleUpdateActor(selectedActor.id, {
                          rotationY: rad,
                          rotation: [prevRot[0], rad, prevRot[2]],
                        });
                      }}
                    />
                  </div>

                  {/* Uniform Scale Slider */}
                  <div className="otv-d3d-slider-field">
                    <div className="otv-d3d-slider-head">
                      <span>{isZh ? '等比缩放 Scale' : 'Uniform Scale'}</span>
                      <span className="otv-d3d-mono">
                        {(selectedActor.uniformScale ?? 1).toFixed(2)}x
                      </span>
                    </div>
                    <Slider
                      label="Actor uniform scale"
                      min={0.5}
                      max={1.8}
                      step={0.05}
                      value={selectedActor.uniformScale ?? 1}
                      onPreview={(val) =>
                        handleUpdateActor(selectedActor.id, { uniformScale: val })
                      }
                      onCommit={(val) =>
                        handleUpdateActor(selectedActor.id, { uniformScale: val })
                      }
                    />
                  </div>

                  {/* Color Swatch Picker */}
                  <div className="otv-d3d-field">
                    <span className="otv-d3d-label">{isZh ? '标识颜色' : 'Marker Color'}</span>
                    <div className="otv-d3d-swatches">
                      {ACTOR_SWATCH_COLORS.map((hex) => (
                        <Button
                          key={hex}
                          type="button"
                          variant="plain"
                          className={cn(
                            'otv-d3d-swatch-btn',
                            selectedActor.color === hex && 'active',
                          )}
                          onClick={() =>
                            handleUpdateActor(selectedActor.id, { color: hex })
                          }
                          aria-label={`Color ${hex}`}
                        >
                          <svg viewBox="0 0 18 18" className="otv-d3d-swatch-svg" aria-hidden="true">
                            <circle cx="9" cy="9" r="7" fill={hex} />
                          </svg>
                        </Button>
                      ))}
                    </div>
                  </div>

                  <div className="otv-d3d-grid-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      onClick={() =>
                        handleUpdateActor(selectedActor.id, {
                          visible: selectedActor.visible === false,
                        })
                      }
                      icon={
                        selectedActor.visible === false ? (
                          <RiEyeOffLine size={12} aria-hidden="true" />
                        ) : (
                          <RiEyeLine size={12} aria-hidden="true" />
                        )
                      }
                    >
                      {selectedActor.visible === false
                        ? isZh ? '显示角色' : 'Show'
                        : isZh ? '隐藏角色' : 'Hide'}
                    </Button>
                    {stage.actors.length > 1 && (
                      <Button
                        type="button"
                        variant="danger"
                        size="xs"
                        onClick={() => handleDeleteActor(selectedActor.id)}
                        icon={<RiDeleteBinLine size={12} aria-hidden="true" />}
                      >
                        {isZh ? '删除角色' : 'Delete'}
                      </Button>
                    )}
                  </div>
                </TabsPanel>

                <TabsPanel value="pose" className="otv-d3d-tab-panel">
                  <div className="otv-d3d-section-label">
                    {isZh ? '8 种表演姿势预设' : 'Pose Presets'}
                  </div>
                  <div className="otv-d3d-grid-2">
                    {POSE_ORDER.map((poseKey) => {
                      const spec = POSE_PRESETS[poseKey];
                      const active = (selectedActor.posePreset ?? 'idle') === poseKey;
                      return (
                        <Button
                          key={poseKey}
                          type="button"
                          variant="ghost"
                          className="otv-editor-toggle"
                          aria-pressed={active}
                          size="xs"
                          onClick={() =>
                            handleUpdateActor(selectedActor.id, {
                              posePreset: poseKey as Stage3DPosePreset,
                              poseJoints: undefined,
                            })
                          }
                        >
                          {isZh ? spec.labelZh : spec.labelEn}
                        </Button>
                      );
                    })}
                  </div>

                  <div className="otv-d3d-section-label">
                    <span>{isZh ? '骨骼关节微调' : 'Joint Fine-Tuning'}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      icon={<RiResetLeftLine size={11} aria-hidden="true" />}
                      onClick={() =>
                        handleUpdateActor(selectedActor.id, { poseJoints: undefined })
                      }
                    >
                      {isZh ? '重置' : 'Reset'}
                    </Button>
                  </div>

                  {JOINT_CONTROLS.map((jc) => {
                    const basePose =
                      POSE_PRESETS[selectedActor.posePreset ?? 'idle'] ?? POSE_PRESETS.idle;
                    const rad =
                      selectedActor.poseJoints?.[jc.key] ?? basePose.joints[jc.key];
                    const deg = radToDeg(rad);
                    return (
                      <div key={jc.key} className="otv-d3d-slider-field">
                        <div className="otv-d3d-slider-head">
                          <span>{isZh ? jc.zh : jc.en}</span>
                          <span className="otv-d3d-mono">{deg}°</span>
                        </div>
                        <Slider
                          label={jc.en}
                          min={jc.minDeg}
                          max={jc.maxDeg}
                          step={2}
                          value={deg}
                          onPreview={(nextDeg) =>
                            handleUpdateActor(selectedActor.id, {
                              poseJoints: {
                                ...(selectedActor.poseJoints ?? {}),
                                [jc.key]: degToRad(nextDeg),
                              },
                            })
                          }
                          onCommit={(nextDeg) =>
                            handleUpdateActor(selectedActor.id, {
                              poseJoints: {
                                ...(selectedActor.poseJoints ?? {}),
                                [jc.key]: degToRad(nextDeg),
                              },
                            })
                          }
                        />
                      </div>
                    );
                  })}
                </TabsPanel>
              </Tabs>
            </div>
          )}

          {selectedCamera && (
            <div className="otv-d3d-panel-scroll">
              <div className="otv-d3d-panel-header">
                <span>{selectedCamera.label}</span>
                <Badge variant="info" size="sm">
                  {isZh ? '机位' : 'Camera'}
                </Badge>
              </div>

              <div className="otv-d3d-field">
                <label className="otv-d3d-label">{isZh ? '机位名称' : 'Camera Label'}</label>
                <Input
                  type="text"
                  size="default"
                  aria-label={isZh ? '机位名称' : 'Camera Label'}
                  value={selectedCamera.label}
                  onChange={(e) =>
                    handleUpdateCamera(selectedCamera.id, { label: e.target.value })
                  }
                />
              </div>

              <div className="otv-d3d-field">
                <span className="otv-d3d-label">{isZh ? '画幅遮罩比例' : 'Aspect Ratio'}</span>
                <div className="otv-d3d-grid-2">
                  {ASPECT_RATIO_OPTIONS.map((opt) => (
                    <Button
                      key={opt.value}
                      type="button"
                      variant="ghost"
                      className="otv-editor-toggle"
                      aria-pressed={(selectedCamera.aspectRatio ?? '16:9') === opt.value}
                      size="xs"
                      onClick={() =>
                        handleUpdateCamera(selectedCamera.id, {
                          aspectRatio: opt.value,
                        })
                      }
                    >
                      {opt.label}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="otv-d3d-slider-field">
                <div className="otv-d3d-slider-head">
                  <span>{isZh ? '等效焦距 (mm)' : 'Focal Length (mm)'}</span>
                  <span className="otv-d3d-mono">
                    {selectedCamera.focalLengthMm ?? fovToFocalLength(selectedCamera.fov ?? 45)}mm
                  </span>
                </div>
                <Slider
                  label="Camera focal length"
                  min={14}
                  max={135}
                  step={1}
                  value={
                    selectedCamera.focalLengthMm ?? fovToFocalLength(selectedCamera.fov ?? 45)
                  }
                  onPreview={(mm) =>
                    handleUpdateCamera(selectedCamera.id, {
                      focalLengthMm: mm,
                      fov: focalLengthToFov(mm),
                    })
                  }
                  onCommit={(mm) =>
                    handleUpdateCamera(selectedCamera.id, {
                      focalLengthMm: mm,
                      fov: focalLengthToFov(mm),
                    })
                  }
                />
              </div>

              <div className="otv-d3d-field">
                <span className="otv-d3d-label">{isZh ? '相机位置 XYZ' : 'Camera Position'}</span>
                <div className="otv-d3d-xyz-grid">
                  {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                    <InputNumber
                      key={axis}
                      size="small"
                      controls={false}
                      step={0.1}
                      precision={2}
                      prefix={<span className="otv-d3d-xyz-tag">{axis}</span>}
                      inputClassName="otv-d3d-num-input"
                      aria-label={`${isZh ? '相机位置' : 'Camera Position'} ${axis}`}
                      value={round2(selectedCamera.position[idx])}
                      onValueChange={(val) => {
                        if (val === null || !Number.isFinite(val)) return;
                        const next: [number, number, number] = [...selectedCamera.position];
                        next[idx] = val;
                        handleUpdateCamera(selectedCamera.id, { position: next });
                      }}
                    />
                  ))}
                </div>
              </div>

              <div className="otv-d3d-field">
                <span className="otv-d3d-label">{isZh ? '焦点目标 Target' : 'Look Target'}</span>
                <div className="otv-d3d-xyz-grid">
                  {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                    <InputNumber
                      key={axis}
                      size="small"
                      controls={false}
                      step={0.1}
                      precision={2}
                      prefix={<span className="otv-d3d-xyz-tag">{axis}</span>}
                      inputClassName="otv-d3d-num-input"
                      aria-label={`${isZh ? '焦点目标' : 'Look Target'} ${axis}`}
                      value={round2(selectedCamera.target[idx])}
                      onValueChange={(val) => {
                        if (val === null || !Number.isFinite(val)) return;
                        const next: [number, number, number] = [...selectedCamera.target];
                        next[idx] = val;
                        handleUpdateCamera(selectedCamera.id, { target: next });
                      }}
                    />
                  ))}
                </div>
              </div>

              <div className="otv-d3d-grid-2">
                <Button
                  type="button"
                  variant="primary"
                  size="xs"
                  icon={<RiCameraLensLine size={12} aria-hidden="true" />}
                  onClick={() => {
                    patchStage({ activeCameraId: selectedCamera.id }, { recordUndo: false });
                    setViewMode('camera');
                  }}
                >
                  {isZh ? '进入机位视角' : 'Enter Cam View'}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  icon={<RiSave3Line size={13} aria-hidden="true" />}
                  onClick={() => handleOverwriteCameraWithCurrentView(selectedCamera.id)}
                >
                  {isZh ? '覆盖当前视角' : 'Update Pose'}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="otv-editor-toggle"
                  aria-pressed={stage.startCameraId === selectedCamera.id}
                  size="xs"
                  onClick={() => patchStage({ startCameraId: selectedCamera.id })}
                >
                  {isZh ? '设为起点 A' : 'Set Start A'}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="otv-editor-toggle"
                  aria-pressed={stage.endCameraId === selectedCamera.id}
                  size="xs"
                  onClick={() => patchStage({ endCameraId: selectedCamera.id })}
                >
                  {isZh ? '设为终点 B' : 'Set End B'}
                </Button>
              </div>

              {stage.cameras.length > 1 && (
                <Button
                  type="button"
                  variant="danger"
                  size="xs"
                  icon={<RiDeleteBinLine size={12} aria-hidden="true" />}
                  onClick={() => handleDeleteCamera(selectedCamera.id)}
                >
                  {isZh ? '删除此机位' : 'Delete Camera'}
                </Button>
              )}
            </div>
          )}

          {selectedProp && (
            <div className="otv-d3d-panel-scroll">
              <div className="otv-d3d-panel-header">
                <span>{selectedProp.label}</span>
                <Badge variant="neutral" size="sm">
                  {selectedProp.kind}
                </Badge>
              </div>

              <div className="otv-d3d-field">
                <label className="otv-d3d-label">{isZh ? '道具名称' : 'Prop Name'}</label>
                <Input
                  type="text"
                  size="default"
                  aria-label={isZh ? '道具名称' : 'Prop Name'}
                  value={selectedProp.label}
                  onChange={(e) =>
                    handleUpdateProp(selectedProp.id, { label: e.target.value })
                  }
                />
              </div>

              <div className="otv-d3d-field">
                <span className="otv-d3d-label">{isZh ? '位置 Position (m)' : 'Position (m)'}</span>
                <div className="otv-d3d-xyz-grid">
                  {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                    <InputNumber
                      key={axis}
                      size="small"
                      controls={false}
                      step={0.1}
                      precision={2}
                      prefix={<span className="otv-d3d-xyz-tag">{axis}</span>}
                      inputClassName="otv-d3d-num-input"
                      aria-label={`${isZh ? '位置' : 'Position'} ${axis}`}
                      value={round2(selectedProp.position[idx])}
                      onValueChange={(val) => {
                        if (val === null || !Number.isFinite(val)) return;
                        const next: [number, number, number] = [...selectedProp.position];
                        next[idx] = val;
                        handleUpdateProp(selectedProp.id, { position: next });
                      }}
                    />
                  ))}
                </div>
              </div>

              <div className="otv-d3d-field">
                <span className="otv-d3d-label">{isZh ? '旋转 Rotation (°)' : 'Rotation (°)'}</span>
                <div className="otv-d3d-xyz-grid">
                  {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                    <InputNumber
                      key={axis}
                      size="small"
                      controls={false}
                      step={5}
                      precision={0}
                      prefix={<span className="otv-d3d-xyz-tag">{axis}</span>}
                      inputClassName="otv-d3d-num-input"
                      aria-label={`${isZh ? '旋转' : 'Rotation'} ${axis}`}
                      value={radToDeg(selectedProp.rotation[idx])}
                      onValueChange={(deg) => {
                        if (deg === null || !Number.isFinite(deg)) return;
                        const next: [number, number, number] = [...selectedProp.rotation];
                        next[idx] = degToRad(deg);
                        handleUpdateProp(selectedProp.id, { rotation: next });
                      }}
                    />
                  ))}
                </div>
              </div>

              <div className="otv-d3d-field">
                <span className="otv-d3d-label">{isZh ? '缩放 Scale' : 'Scale'}</span>
                <div className="otv-d3d-xyz-grid">
                  {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                    <InputNumber
                      key={axis}
                      size="small"
                      controls={false}
                      step={0.1}
                      precision={2}
                      min={0.1}
                      prefix={<span className="otv-d3d-xyz-tag">{axis}</span>}
                      inputClassName="otv-d3d-num-input"
                      aria-label={`${isZh ? '缩放' : 'Scale'} ${axis}`}
                      value={round2(selectedProp.scale[idx])}
                      onValueChange={(val) => {
                        if (val === null || !Number.isFinite(val) || val <= 0.05) return;
                        const next: [number, number, number] = [...selectedProp.scale];
                        next[idx] = val;
                        handleUpdateProp(selectedProp.id, { scale: next });
                      }}
                    />
                  ))}
                </div>
              </div>

              {selectedProp.kind !== 'glb' && (
                <div className="otv-d3d-field">
                  <span className="otv-d3d-label">{isZh ? '白模材质色' : 'Material Tint'}</span>
                  <div className="otv-d3d-swatches">
                    {PROP_SWATCH_COLORS.map((hex) => (
                      <Button
                        key={hex}
                        type="button"
                        variant="plain"
                        className={cn(
                          'otv-d3d-swatch-btn',
                          selectedProp.color === hex && 'active',
                        )}
                        onClick={() => handleUpdateProp(selectedProp.id, { color: hex })}
                        aria-label={`Prop color ${hex}`}
                      >
                        <svg viewBox="0 0 18 18" className="otv-d3d-swatch-svg" aria-hidden="true">
                          <circle cx="9" cy="9" r="7" fill={hex} />
                        </svg>
                      </Button>
                    ))}
                  </div>
                </div>
              )}

              <div className="otv-d3d-grid-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  icon={<DuplicateIcon size={12} aria-hidden="true" />}
                  onClick={() => handleDuplicateProp(selectedProp)}
                >
                  {isZh ? '复制道具' : 'Duplicate'}
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  size="xs"
                  icon={<RiDeleteBinLine size={12} aria-hidden="true" />}
                  onClick={() => handleDeleteProp(selectedProp.id)}
                >
                  {isZh ? '删除道具' : 'Delete'}
                </Button>
              </div>
            </div>
          )}

          {!selectedActor && !selectedCamera && !selectedProp && (
            <div className="otv-d3d-panel-scroll">
              <div className="otv-d3d-panel-header">
                <span>{isZh ? '属性检查器' : 'Inspector'}</span>
              </div>
              <div className="otv-d3d-empty-inspector">
                <RiBox3Line size={22} aria-hidden="true" />
                <div className="otv-d3d-empty-title">
                  {isZh ? '在 3D 视口中点击任意物体' : 'Click any object in the 3D scene'}
                </div>
                <div className="otv-d3d-muted-note">
                  {isZh
                    ? '支持选中角色调整站位与 8 种姿势骨骼、调整机位焦段与遮罩画幅，或拖拽 3D 白模道具。'
                    : 'Select actors to edit blocking & poses, cameras for lens/framing, or props to transform.'}
                </div>
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};

export default Director3DWorkbench;

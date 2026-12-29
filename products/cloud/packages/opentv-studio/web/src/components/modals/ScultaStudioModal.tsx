import { useI18n } from '../../store/useI18n';
import { ModalDialog, ModalTitle } from './ModalDialog';
import { animateSpinner } from '@/utils/animateSpinner';
import { formatUserError } from '@/utils/errorDisplay';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import RiBox3Line from 'open-design-ui/icons/box-3-line';
import RiCheckboxCircleLine from 'open-design-ui/icons/checkbox-circle-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiCpuLine from 'open-design-ui/icons/cpu-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiGridLine from 'open-design-ui/icons/grid-line';
import RiImageLine from 'open-design-ui/icons/image-line';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiPlayLine from 'open-design-ui/icons/play-line';
import RiScreenshot2Line from 'open-design-ui/icons/screenshot-2-line';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import RiStackLine from 'open-design-ui/icons/stack-line';
import RiSunLine from 'open-design-ui/icons/sun-line';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import { Input } from 'open-design-ui/input';
import type {
  AssetItem,
  AssetRef,
  ScultaBuildResult,
  ScultaPreset,
  ScultaStatus,
} from '@shared/types';
import { api, JobCancelledError } from '@/api/client';
import {
  GlbViewport,
  type GlbCameraPreset,
  type GlbLightingPreset,
} from '@/components/canvas/GlbViewport';
import { SelectDropdown } from '@/components/common/SelectDropdown';
import { useAppStore } from '@/store/useAppStore';
import { trackUiClick } from '@/tracking/tracert';

export interface ScultaStudioModalProps {
  initialAssetPath?: string;
}

type StudioViewOption = 'quad' | 'iso' | 'front' | 'back' | 'left' | 'right' | 'top';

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

export const ScultaStudioModal: React.FC<ScultaStudioModalProps> = ({
  initialAssetPath,
}) => {
  const locale = useAppStore((s) => s.locale);
  const project = useAppStore((s) => s.getActiveProject());
  const activeCanvasId = useAppStore((s) => s.activeCanvasId);
  const projectAssets = useAppStore((s) => s.projectAssets);
  const refreshProjectAssets = useAppStore((s) => s.refreshProjectAssets);
  const addNode = useAppStore((s) => s.addNode);
  const closeModal = useAppStore((s) => s.closeModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const isZh = locale === 'zh-CN';

  const [status, setStatus] = useState<ScultaStatus | null>(null);
  const [presets, setPresets] = useState<ScultaPreset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState<string>('');

  const [modelName, setModelName] = useState('cyber-street-lamp');
  const [code, setCode] = useState('');
  const [unit, setUnit] = useState<'m' | 'mm'>('m');
  const [renderView, setRenderView] = useState<StudioViewOption>('quad');
  const [drawBlueprint, setDrawBlueprint] = useState(false);

  const [building, setBuilding] = useState(false);
  const [capturing, setCapturing] = useState<null | 'image' | 'video' | 'sheet'>(null);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<ScultaBuildResult | null>(null);

  const [activeGlbPath, setActiveGlbPath] = useState<string | null>(
    initialAssetPath ?? null,
  );
  const [lightingPreset, setLightingPreset] = useState<GlbLightingPreset>('studio');
  const [showGrid, setShowGrid] = useState(true);
  const [activeCameraLabel, setActiveCameraLabel] = useState<GlbCameraPreset>('iso');
  const [meshStats, setMeshStats] = useState<{ meshes: number; triangles: number }>({
    meshes: 0,
    triangles: 0,
  });

  const captureRef = useRef<(() => Promise<Blob | null>) | null>(null);
  const cameraPresetRef = useRef<((preset: GlbCameraPreset) => void) | null>(null);

  const glbAssets = useMemo(() => {
    if (!project) return [];
    const list = projectAssets[project.id] ?? [];
    return list.filter(
      (a) =>
        a.kind === 'model3d' ||
        a.relativePath.toLowerCase().endsWith('.glb'),
    );
  }, [project, projectAssets]);

  const labels = useI18n().desktopControls;

  // Fetch Sculta status + presets + project assets on open
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const [st, presetList] = await Promise.all([
          api.getScultaStatus().catch(() => null),
          api.listScultaPresets().catch(() => []),
        ]);
        if (cancelled) return;
        if (st) setStatus(st);
        if (presetList.length > 0) {
          setPresets(presetList);
          const first = presetList[0];
          setSelectedPresetId(first.id);
          setModelName(first.id);
          setUnit(first.unit ?? 'm');
          setCode(first.code);
        }
      } catch {
        // Ignore initial load errors; status badge will reflect state
      }
    })();

    if (project) {
      void refreshProjectAssets(project.id);
    }

    return () => {
      cancelled = true;
    };
  }, [project, refreshProjectAssets]);

  // Auto-select initialAssetPath or latest existing GLB if none selected yet
  useEffect(() => {
    if (initialAssetPath) {
      setActiveGlbPath(initialAssetPath);
      return;
    }
    if (!activeGlbPath && glbAssets.length > 0) {
      setActiveGlbPath(glbAssets[0].relativePath);
    }
  }, [initialAssetPath, glbAssets, activeGlbPath]);

  const activeGlbUrl = useMemo(() => {
    if (!project || !activeGlbPath) return null;
    const matched = glbAssets.find((a) => a.relativePath === activeGlbPath);
    return api.getAssetFileUrl(project.id, matched ?? activeGlbPath);
  }, [project, activeGlbPath, glbAssets]);

  const handleSelectPreset = (preset: ScultaPreset) => {
    setSelectedPresetId(preset.id);
    setModelName(preset.id);
    setUnit(preset.unit ?? 'm');
    setCode(preset.code);
    setBuildError(null);
  };

  const handleBuild = async () => {
    if (!project) {
      pushToast(
        isZh ? '请先打开一个项目' : 'Open a project first',
        'warning',
      );
      return;
    }
    if (!code.trim()) {
      setBuildError(isZh ? '请输入 Sculta-Pipe 建模代码' : 'Enter Sculta-Pipe code');
      return;
    }

    setBuilding(true);
    setBuildError(null);
    try {
      const result = await api.buildSculta3d(project.id, {
        name: modelName.trim() || 'sculta-scene',
        code,
        unit,
        views: renderView,
        strict: true,
        drawBlueprint,
        canvasId: activeCanvasId ?? undefined,
      });
      setLastResult(result);
      setActiveGlbPath(result.glbAsset.relativePath);
      await refreshProjectAssets(project.id);
      pushToast(
        isZh
          ? `3D 模型已生成（${result.durationMs}ms）`
          : `3D model built in ${result.durationMs}ms`,
        'success',
      );
    } catch (err) {
      if (err instanceof JobCancelledError) return;
      const msg = err instanceof Error ? err.message : String(err);
      setBuildError(formatUserError(msg, isZh ? 'zh-CN' : 'en-US'));
      pushToast(isZh ? '3D 建模失败，请检查建模代码' : 'Could not build the 3D model. Check the code.', 'error');
    } finally {
      setBuilding(false);
    }
  };

  const triggerCameraPreset = (preset: GlbCameraPreset) => {
    setActiveCameraLabel(preset);
    cameraPresetRef.current?.(preset);
  };

  const captureCurrentAngleAsset = async (): Promise<AssetItem | null> => {
    if (!project) {
      pushToast(isZh ? '请先打开一个项目' : 'Open a project first', 'warning');
      return null;
    }
    if (!activeGlbUrl || !captureRef.current) {
      pushToast(
        isZh ? '请先生成或选择一个 3D 模型' : 'Build or select a 3D model first',
        'warning',
      );
      return null;
    }

    const blob = await captureRef.current();
    if (!blob) {
      throw new Error(
        isZh ? '无法截取 3D 预览，请重新加载场景后再试' : 'Failed to capture 3D viewport',
      );
    }

    const stem = (modelName.trim() || '3d-shot').replace(/[^a-zA-Z0-9_-]/g, '-');
    const filename = `${stem}-${activeCameraLabel}-${lightingPreset}.png`;
    const file = new File([blob], filename, { type: 'image/png' });
    const uploaded = await api.uploadAsset(project.id, file, {
      category: 'scene',
      role: 'reference',
    });
    await refreshProjectAssets(project.id);
    return uploaded;
  };

  const handleCaptureToImageNode = async () => {
    setCapturing('image');
    try {
      const asset = await captureCurrentAngleAsset();
      if (!asset) return;

      const labelBase = modelName.trim() || '3D 机位';
      addNode('image', {
        data: {
          label: isZh
            ? `3D 机位 · ${labelBase} (${activeCameraLabel})`
            : `3D Angle · ${labelBase} (${activeCameraLabel})`,
          status: 'completed',
          mode: 'image-to-image',
          outputAssets: [toAssetRef(asset)],
          prompt: isZh
            ? `保持 3D 白模机位与空间透视（${labelBase}, ${activeCameraLabel} 视角），精绘为电影级质感关键帧`
            : `Keep exact 3D camera perspective (${labelBase}, ${activeCameraLabel} view), render as cinematic stylized keyframe`,
        },
      });
      pushToast(
        isZh
          ? '已截取当前机位并创建图片节点（可继续旋转截取多机位）'
          : 'Captured camera angle to ImageNode (orbit to capture more angles)',
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setCapturing(null);
    }
  };

  const handleCaptureAndWireVideo = async () => {
    setCapturing('video');
    try {
      const asset = await captureCurrentAngleAsset();
      if (!asset) return;

      const labelBase = modelName.trim() || '3D 场景';
      const imgNode = addNode('image', {
        data: {
          label: isZh
            ? `3D 首帧 · ${labelBase} (${activeCameraLabel})`
            : `3D Keyframe · ${labelBase} (${activeCameraLabel})`,
          status: 'completed',
          mode: 'image-to-image',
          outputAssets: [toAssetRef(asset)],
          prompt: isZh
            ? `基于 3D 白模构图（${labelBase}, ${activeCameraLabel}），保留建筑结构与透视，电影光影渲染`
            : `Stylize 3D blocking (${labelBase}, ${activeCameraLabel}), preserve exact spatial geometry and lighting`,
        },
      });

      if (imgNode) {
        addNode('video', {
          connectFromId: imgNode.id,
          position: {
            x: imgNode.position.x + 360,
            y: imgNode.position.y,
          },
          data: {
            label: isZh
              ? `3D 运镜视频 · ${labelBase}`
              : `3D Shot Video · ${labelBase}`,
            mode: 'image-to-video',
            durationSec: 5,
            prompt: isZh
              ? `从当前 3D 机位缓慢推进镜头，保持空间透视与结构稳定，电影感微动态与光影流动`
              : `Slow cinematic dolly push-in from this exact 3D framing, locked spatial geometry, atmospheric light`,
          },
        });
      }

      pushToast(
        isZh
          ? '已创建「3D 机位图片 → 视频节点」连线（可直接运行 HappyWan / Magi2 / H3）'
          : 'Created wired ImageNode -> VideoNode ready for HappyWan / Magi2 / H3',
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setCapturing(null);
    }
  };

  const handleAddStudioSheet = async () => {
    if (!project) {
      pushToast(isZh ? '请先打开一个项目' : 'Open a project first', 'warning');
      return;
    }

    setCapturing('sheet');
    try {
      let sheetAsset = lastResult?.previewAsset;

      // If viewing an existing GLB without a freshly built previewAsset, render quad view via Sculta
      if (!sheetAsset && activeGlbPath) {
        const rendered = await api.renderScultaViews(project.id, {
          glbRelativePath: activeGlbPath,
          views: 'quad',
          canvasId: activeCanvasId ?? undefined,
        });
        sheetAsset = rendered.previewAsset;
        await refreshProjectAssets(project.id);
      }

      if (!sheetAsset) {
        pushToast(
          isZh ? '请先生成 3D 模型后再加入 4 视角图' : 'Build a 3D model first',
          'warning',
        );
        return;
      }

      const labelBase = modelName.trim() || '3D 白模';
      addNode('image', {
        data: {
          label: isZh
            ? `3D 多视角参考 · ${labelBase}`
            : `3D Multi-View Sheet · ${labelBase}`,
          status: 'completed',
          mode: 'image-to-image',
          outputAssets: [toAssetRef(sheetAsset)],
          prompt: isZh
            ? `3D 空间一致性参考图（${labelBase}），可连线到多图生视频 锁定场景结构`
            : `3D spatial consistency sheet (${labelBase}) for multi-reference video generation`,
        },
      });
      pushToast(
        isZh ? '4 视角白模图已加入画布' : 'Studio multi-view sheet added to canvas',
        'success',
      );
    } catch (err) {
      if (err instanceof JobCancelledError) return;
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setCapturing(null);
    }
  };

  const cameraButtons: Array<{ id: GlbCameraPreset; zh: string; en: string }> = [
    { id: 'front', zh: '正面', en: 'Front' },
    { id: 'iso', zh: '等轴', en: 'Iso' },
    { id: 'low', zh: '低机位', en: 'Low' },
    { id: 'left', zh: '左侧', en: 'Left' },
    { id: 'right', zh: '右侧', en: 'Right' },
    { id: 'top', zh: '俯拍', en: 'Top' },
  ];

  const lightingButtons: Array<{ id: GlbLightingPreset; zh: string; en: string }> = [
    { id: 'studio', zh: '棚拍 Studio', en: 'Studio' },
    { id: 'cyber', zh: '赛博 Cyber', en: 'Cyber' },
    { id: 'golden', zh: '落日 Golden', en: 'Golden' },
  ];

  return (
    <ModalDialog onDismiss={closeModal} testId="sculta-studio-modal"
      style={{ maxWidth: 1120, width: '96vw', height: '86vh', maxHeight: 820 }}>
        {/* Header */}
        <div className="otv-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-10)', minWidth: 0 }}>
            <span className="otv-brand-icon" style={{ width: 26, height: 26 }}>
              <RiBox3Line size={15} />
            </span>
            <div style={{ minWidth: 0 }}>
              <ModalTitle className="otv-modal-title" style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-8)' }}>
                <span>
                  {isZh ? '3D 建模工作室' : '3D Modeling Studio'}
                </span>
                {status && (
                  <span
                    className={`otv-badge ${
                      status.mode === 'native'
                        ? 'otv-badge-success'
                        : status.mode === 'npx'
                          ? 'otv-badge-cyan'
                          : 'otv-badge-warning'
                    }`}
                  >
                    <RiCpuLine size={11} />
                    <span>
                      {status.mode === 'native'
                        ? (isZh ? '建模工具已就绪' : 'Ready')
                        : status.mode === 'npx'
                          ? (isZh ? '首次使用可能下载建模工具' : 'May download modeling tools on first use')
                          : (isZh ? '建模工具不可用' : 'Modeling tools unavailable')}
                    </span>
                  </span>
                )}
              </ModalTitle>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-8)' }}>
            {glbAssets.length > 0 && (
              <SelectDropdown
                size="md"
                style={{ maxWidth: 230 }}
                value={activeGlbPath ?? ''}
                ariaLabel={isZh ? '切换项目内已有 3D GLB 模型' : 'Open existing project GLB'}
                onValueChange={(val) => {
                  const next = val || null;
                  setActiveGlbPath(next);
                  if (next) {
                    const matched = glbAssets.find((a) => a.relativePath === next);
                    if (matched) {
                      setModelName(matched.name.replace(/\.glb$/i, ''));
                    }
                  }
                }}
                options={[
                  {
                    value: '',
                    label: isZh ? `已有 GLB 模型 (${glbAssets.length})` : `Project GLBs (${glbAssets.length})`,
                  },
                  ...glbAssets.map((asset) => ({ value: asset.relativePath, label: asset.name })),
                ]}
              />
            )}
            <Button
              type="button"
              variant="ghost"
              size="md"
              onClick={closeModal}
              aria-label={isZh ? '关闭' : 'Close'}
              icon={<RiCloseLine size={16} aria-hidden="true" />}
            />
          </div>
        </div>

        {/* 2-Column Studio Body */}
        <div
          className="otv-modal-body"
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(350px, 430px) minmax(0, 1fr)',
            gap: 'var(--od-space-16)',
            overflow: 'hidden',
            padding: 'var(--od-space-16)',
          }}
        >
          {/* Left Column: Presets + Sculta-Pipe Editor + Build Controls */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--od-space-10)',
              minHeight: 0,
              overflowY: 'auto',
              paddingRight: 'var(--od-space-2)',
            }}
          >
            {/* Preset Chips */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-6)' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: 'var(--od-text-xs)',
                  color: 'var(--otv-text-2)',
                  fontWeight: 600,
                }}
              >
                <span>{isZh ? '短剧 / 漫剧一键 3D 预设' : '1-Click 3D Scene Presets'}</span>
                {status?.mode === 'missing' && (
                  <details><summary>{isZh ? '安装说明' : 'Setup instructions'}</summary>{status.hint}</details>
                )}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--od-space-6)' }}>
                {presets.map((preset) => {
                  const active = selectedPresetId === preset.id;
                  return (
                    <Button
                      key={preset.id}
                      type="button"
                      variant="plain"
                      className={`otv-pill ${active ? 'active' : ''}`}
                      style={{ height: 28, padding: '0 var(--od-space-10)', fontSize: 'var(--od-text-xs)' }}
                      onClick={() => handleSelectPreset(preset)}
                      title={preset.description}
                    >
                      <RiSparkling2Line size={11} aria-hidden="true" />
                      <span>{isZh ? preset.name : preset.nameEn}</span>
                    </Button>
                  );
                })}
              </div>
            </div>

            {/* Name, Unit, Render View */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 68px 104px',
                gap: 'var(--od-space-8)',
              }}
            >
              <Input
                type="text"
                size="default"
                aria-label={labels.model}
                value={modelName}
                onChange={(e) => setModelName(e.target.value)}
                placeholder={isZh ? '模型名称 (如 cyber-street)' : 'Model name'}
              />
              <SelectDropdown
                size="md"
                style={{ width: '100%' }}
                value={unit}
                ariaLabel={isZh ? '建模单位' : 'Model unit'}
                onValueChange={(val) => setUnit(val as 'm' | 'mm')}
                options={[
                  { value: 'm', label: 'm' },
                  { value: 'mm', label: 'mm' },
                ]}
              />
              <SelectDropdown
                size="md"
                style={{ width: '100%' }}
                value={renderView}
                ariaLabel={isZh ? '棚拍预览图视角' : 'Studio render view'}
                onValueChange={(val) => setRenderView(val as StudioViewOption)}
                options={[
                  { value: 'quad', label: isZh ? '4 视角 Quad' : 'Quad (4-view)' },
                  { value: 'iso', label: isZh ? '等轴 Iso' : 'Iso' },
                  { value: 'front', label: isZh ? '正面 Front' : 'Front' },
                  { value: 'back', label: isZh ? '背面 Back' : 'Back' },
                  { value: 'left', label: isZh ? '左侧 Left' : 'Left' },
                  { value: 'right', label: isZh ? '右侧 Right' : 'Right' },
                  { value: 'top', label: isZh ? '俯视 Top' : 'Top' },
                ]}
              />
            </div>

            {/* Code Editor */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                flex: '1 1 200px',
                minHeight: 190,
                gap: 'var(--od-space-6)',
              }}
            >
              <textarea
                className="otv-textarea"
                aria-label={labels.script} value={code}
                onChange={(e) => setCode(e.target.value)}
                spellCheck={false}
                placeholder={`# Sculta-Pipe (Z-up, default m)\nbase = box(1.2, 0.8, 0.2, at=(0,0,0.1)) | mat("primary", color=(0.3,0.34,0.4))`}
                style={{
                  flex: '1 1 auto',
                  minHeight: 180,
                  resize: 'none',
                  fontFamily: 'var(--otv-font-mono)',
                  fontSize: 'var(--od-text-xs)',
                  lineHeight: 1.5,
                  whiteSpace: 'pre',
                  overflowWrap: 'normal',
                  overflowX: 'auto',
                }}
              />

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 'var(--od-space-8)',
                }}
              >
                <Checkbox
                  className="text-step-12 text-text-2"
                  checked={drawBlueprint}
                  onChange={(e) => setDrawBlueprint(e.target.checked)}
                >
                  <span>{isZh ? '同时导出三视图蓝图 SVG' : 'Export 3-view SVG blueprint'}</span>
                </Checkbox>

                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  disabled={building || !project || status?.mode === 'missing'}
                  icon={
                    building ? (
                      <RiLoader4Line ref={animateSpinner} size={14} className="otv-spin" aria-hidden="true" />
                    ) : (
                      <RiPlayLine size={13} aria-hidden="true" />
                    )
                  }
                  onClick={() => {
                    trackUiClick('stage3d', 'build_scene', {
                      ...(project?.id ? { work_id: project.id } : {}),
                    });
                    void handleBuild();
                  }}
                  data-testid="sculta-build-btn"
                >
                  <span>
                    {building
                      ? isZh
                        ? '正在生成 3D...'
                        : 'Building 3D...'
                      : isZh
                        ? '生成 3D 并预览'
                        : 'Build 3D'}
                  </span>
                </Button>
              </div>
            </div>

            {/* Build Error */}
            {buildError && (
              <div
                style={{
                  padding: 'var(--od-space-8) var(--od-space-10)',
                  borderRadius: 'var(--otv-radius-sm)',
                  background: 'var(--otv-danger-soft)',
                  color: 'var(--otv-danger)',
                  fontSize: 'var(--od-text-xs)',
                  lineHeight: 1.45,
                  wordBreak: 'break-word',
                }}
              >
                <details>
                  <summary>{isZh ? '查看建模错误详情' : 'View build error details'}</summary>
                  {buildError}
                </details>
              </div>
            )}

            {/* Build Result & Studio Preview Thumbnail */}
            {lastResult && (
              <div
                className="otv-card"
                style={{
                  background: 'var(--otv-surface-2)',
                  border: '1px solid var(--otv-border-subtle)',
                  padding: 'var(--od-space-10)',
                  gap: 'var(--od-space-8)',
                  flexShrink: 0,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 'var(--od-space-8)',
                  }}
                >
                  <span className="otv-badge otv-badge-success">
                    <RiCheckboxCircleLine size={11} />
                    <span>{lastResult.durationMs}ms</span>
                  </span>
                  {lastResult.lintSummary && (
                    <span
                      className="otv-subtle"
                      style={{
                        fontSize: 'var(--od-text-xs)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={lastResult.lintSummary}
                    >
                      {lastResult.lintSummary}
                    </span>
                  )}
                </div>

                {lastResult.previewAsset && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-10)' }}>
                    <img
                      src={api.getAssetFileUrl(lastResult.previewAsset.projectId, lastResult.previewAsset)}
                      alt={lastResult.previewAsset.name}
                      style={{
                        width: 72,
                        height: 72,
                        objectFit: 'cover',
                        borderRadius: 'var(--otv-radius-xs)',
                        border: '1px solid var(--otv-border)',
                        background: 'var(--od-inset)',
                        flexShrink: 0,
                      }}
                    />
                    <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--od-space-3, var(--otv-compact-gap))' }}>
                      <div
                        style={{
                          fontSize: 'var(--od-text-sm)',
                          fontWeight: 600,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {lastResult.glbAsset.name}
                      </div>
                      <div className="otv-muted" style={{ fontSize: 'var(--od-text-xs)' }}>
                        {isZh
                          ? '已保存到项目的 3D 素材，并生成棚拍预览图'
                          : 'Saved to the project’s 3D assets with a studio preview'}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right Column: Live Interactive 3D Viewport + Camera & Lighting Controls + Canvas Actions */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--od-space-10)',
              minHeight: 0,
              minWidth: 0,
            }}
          >
            {/* Camera & Lighting Toolbar */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 'var(--od-space-6)',
              }}
            >
              {/* Camera Presets */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-4)', flexWrap: 'wrap' }}>
                {cameraButtons.map((cam) => (
                  <Button
                    key={cam.id}
                    type="button"
                    variant="plain"
                    className={`otv-pill ${activeCameraLabel === cam.id ? 'active' : ''}`}
                    style={{ height: 26, padding: '0 var(--od-space-8)', fontSize: 'var(--od-text-xs)' }}
                    onClick={() => triggerCameraPreset(cam.id)}
                    disabled={!activeGlbUrl}
                  >
                    {isZh ? `${cam.zh} ${cam.en}` : cam.en}
                  </Button>
                ))}
              </div>

              {/* Lighting + Grid + Stats */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-5)', flexWrap: 'wrap' }}>
                {lightingButtons.map((lt) => (
                  <Button
                    key={lt.id}
                    type="button"
                    variant="plain"
                    className={`otv-pill ${lightingPreset === lt.id ? 'active' : ''}`}
                    style={{ height: 26, padding: '0 var(--od-space-8)', fontSize: 'var(--od-text-xs)' }}
                    onClick={() => setLightingPreset(lt.id)}
                  >
                    <RiSunLine size={11} aria-hidden="true" />
                    <span>{isZh ? lt.zh : lt.en}</span>
                  </Button>
                ))}
                <Button
                  type="button"
                  variant="plain"
                  className={`otv-pill ${showGrid ? 'active' : ''}`}
                  style={{ height: 26, padding: '0 var(--od-space-8)', fontSize: 'var(--od-text-xs)' }}
                  aria-pressed={showGrid}
                  onClick={() => setShowGrid((v) => !v)}
                  title={isZh ? '显示/隐藏地面网格' : 'Toggle ground grid'}
                >
                  <RiGridLine size={11} aria-hidden="true" />
                  <span>{isZh ? '网格' : 'Grid'}</span>
                </Button>
                {meshStats.triangles > 0 && (
                  <span className="otv-badge otv-badge-accent">
                    <RiStackLine size={11} />
                    <span>
                      {meshStats.meshes}m · {meshStats.triangles.toLocaleString()} tris
                    </span>
                  </span>
                )}
              </div>
            </div>

            {/* Interactive Three.js GLB Viewport */}
            <div style={{ flex: '1 1 auto', minHeight: 0, position: 'relative' }}>
              <GlbViewport
                url={activeGlbUrl}
                lightingPreset={lightingPreset}
                showGrid={showGrid}
                onCaptureRef={captureRef}
                cameraPresetRef={cameraPresetRef}
                onLoadStats={setMeshStats}
              />
              {activeGlbUrl && (
                <div
                  style={{
                    position: 'absolute',
                    left: 10,
                    bottom: 10,
                    padding: 'var(--od-space-4) var(--od-space-8)',
                    borderRadius: 'var(--otv-radius-xs)',
                    background: 'var(--od-panel)',
                    color: 'var(--otv-text-2)',
                    fontSize: 'var(--od-text-xs)',
                    pointerEvents: 'none',
                  }}
                >
                  {isZh
                    ? '左键自由旋转机位 · 滚轮推拉景别 · 右键平移构图'
                    : 'Left-drag orbit · Scroll zoom · Right-drag pan'}
                </div>
              )}
            </div>

            {/* 3 Crisp 1-Click Canvas Actions */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 'var(--od-space-8)',
                paddingTop: 'var(--od-space-2)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-8)', flexWrap: 'wrap' }}>
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  disabled={!activeGlbUrl || capturing !== null}
                  icon={
                    capturing === 'image' ? (
                      <RiLoader4Line ref={animateSpinner} size={13} className="otv-spin" aria-hidden="true" />
                    ) : (
                      <RiScreenshot2Line size={13} aria-hidden="true" />
                    )
                  }
                  onClick={() => void handleCaptureToImageNode()}
                  data-testid="sculta-capture-image-btn"
                >
                  <span>
                    {isZh ? '截取当前机位 → 图片节点' : 'Capture Angle → Image'}
                  </span>
                </Button>

                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  style={{
                    background: 'var(--otv-cyan-soft)',
                    color: 'var(--otv-cyan)',
                  }}
                  disabled={!activeGlbUrl || capturing !== null}
                  icon={
                    capturing === 'video' ? (
                      <RiLoader4Line ref={animateSpinner} size={13} className="otv-spin" aria-hidden="true" />
                    ) : (
                      <RiFilmLine size={13} aria-hidden="true" />
                    )
                  }
                  onClick={() => void handleCaptureAndWireVideo()}
                  data-testid="sculta-capture-video-btn"
                >
                  <span>
                    {isZh ? '截机位 + 连线生视频' : 'Capture + Wire Video'}
                  </span>
                </Button>

                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  disabled={(!lastResult?.previewAsset && !activeGlbPath) || capturing !== null}
                  icon={
                    capturing === 'sheet' ? (
                      <RiLoader4Line ref={animateSpinner} size={13} className="otv-spin" aria-hidden="true" />
                    ) : (
                      <RiImageLine size={13} aria-hidden="true" />
                    )
                  }
                  onClick={() => void handleAddStudioSheet()}
                  data-testid="sculta-add-sheet-btn"
                >
                  <span>
                    {isZh ? '4 视角图加入画布' : 'Add 4-View Sheet'}
                  </span>
                </Button>
              </div>

              <Button
                type="button"
                variant="ghost"
                size="md"
                onClick={closeModal}
              >
                {isZh ? '完成返回画布' : 'Done'}
              </Button>
            </div>
          </div>
        </div>
    </ModalDialog>
  );
};

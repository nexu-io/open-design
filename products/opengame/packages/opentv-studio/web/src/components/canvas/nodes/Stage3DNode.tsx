import React, { useMemo, useState } from 'react';
import type { NodeProps } from '@xyflow/react';
import RiBox3Line from 'open-design-ui/icons/box-3-line';
import RiCodeSSlashLine from 'open-design-ui/icons/code-s-slash-line';
import RiFileTextLine from 'open-design-ui/icons/file-text-line';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiNodeTree from 'open-design-ui/icons/node-tree';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import RiSunLine from 'open-design-ui/icons/sun-line';
import { DirectorChairIcon } from '@/components/common/ToolIcons';
import { Button } from 'open-design-ui/button';
import { cn } from 'open-design-ui/cn';
import type {
  AssetRef,
  CanvasNode,
  CanvasNodeData,
  Stage3DCameraPin,
  Stage3DState,
} from '@shared/types';
import { useI18n } from '@/store/useI18n';
import { resolveStageActors } from '@/utils/stage3dActors';
import { api } from '@/api/client';
import { useAppStore } from '@/store/useAppStore';
import { trackUiClick } from '@/tracking/tracert';
import './Stage3DNode.css';
import { NodeFrame } from './NodeFrame';

const PRESET_SHORT_LABELS: Record<string, { zh: string; en: string }> = {
  'cyber-street-lamp': { zh: '赛博路灯', en: 'Cyber Lamp' },
  'tang-pavilion-base': { zh: '古风亭台', en: 'Tang Pavilion' },
  'scifi-airlock-door': { zh: '科幻舱门', en: 'Sci-Fi Airlock' },
  'interior-stage-room': { zh: '室内分镜房', en: 'Interior Room' },
  'hero-prop-pedestal': { zh: '悬疑道具台', en: 'Prop Pedestal' },
};

const LIGHTING_LABELS: Record<'studio' | 'cyber' | 'golden', { zh: string; en: string }> = {
  studio: { zh: '棚拍', en: 'Studio' },
  cyber: { zh: '赛博', en: 'Cyber' },
  golden: { zh: '落日', en: 'Golden' },
};

function makeDefaultCameras(isZh: boolean): Stage3DCameraPin[] {
  return [
    {
      id: 'cam-1',
      label: isZh ? 'Cam 1 全景' : 'Cam 1 Wide',
      position: [3.8, 2.4, 4.2],
      target: [0, 1.0, 0],
      fov: 45,
    },
    {
      id: 'cam-2',
      label: isZh ? 'Cam 2 过肩' : 'Cam 2 OTS',
      position: [-1.8, 1.65, 2.2],
      target: [0.6, 1.25, -0.3],
      fov: 40,
    },
    {
      id: 'cam-3',
      label: isZh ? 'Cam 3 低仰拍' : 'Cam 3 Low',
      position: [1.6, 0.55, 2.6],
      target: [0, 1.6, 0],
      fov: 42,
    },
    {
      id: 'cam-4',
      label: isZh ? 'Cam 4 俯拍' : 'Cam 4 Top',
      position: [0.2, 5.2, 1.8],
      target: [0, 0.5, 0],
      fov: 48,
    },
  ];
}

function resolveStageState(raw: Stage3DState | undefined, isZh: boolean, actorLabel: string): Stage3DState {
  const cameras =
    raw?.cameras && raw.cameras.length > 0 ? raw.cameras : makeDefaultCameras(isZh);
  const actors = resolveStageActors(raw?.actors, actorLabel);

  return {
    ...raw,
    presetId: raw?.presetId ?? 'interior-stage-room',
    lightingPreset: raw?.lightingPreset ?? 'studio',
    showGrid: raw?.showGrid ?? true,
    cameras,
    actors,
    props: raw?.props ?? [],
  };
}

export const Stage3DNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const nodeData = data as CanvasNodeData;
  const locale = useAppStore((s) => s.locale);
  const project = useAppStore((s) => s.getActiveProject());
  const updateNode = useAppStore((s) => s.updateNode);
  const addNode = useAppStore((s) => s.addNode);
  const connectNodes = useAppStore((s) => s.connectNodes);
  const openModal = useAppStore((s) => s.openModal);
  const openDirector3D = useAppStore((s) => s.openDirector3D);
  const pushToast = useAppStore((s) => s.pushToast);

  const copy = useI18n().stageActors;
  const isZh = locale === 'zh-CN';
  const [syncing, setSyncing] = useState(false);

  const stage = useMemo(
    () => resolveStageState(nodeData.stage3d, isZh, copy.actor),
    [nodeData.stage3d, isZh, copy.actor],
  );

  const activeCanvas = useAppStore((s) => s.getActiveCanvas());

  const { upstreamPrompt, upstreamRefImages } = useMemo(() => {
    if (!activeCanvas) {
      return {
        upstreamPrompt: '',
        upstreamRefImages: [] as Array<{ nodeId: string; label: string; url: string }>,
      };
    }
    const byId = new Map<string, CanvasNode>(activeCanvas.nodes.map((n) => [n.id, n]));
    const incoming = activeCanvas.edges
      .filter((e) => e.target === id)
      .map((e) => byId.get(e.source))
      .filter((n): n is CanvasNode => Boolean(n));

    const textParts: string[] = [];
    const seenText = new Set<string>();
    const refImages: Array<{ nodeId: string; label: string; url: string }> = [];
    const seenImgs = new Set<string>();

    for (const up of incoming) {
      if ((up.type === 'text' || up.type === 'script' || up.type === 'director') && !seenText.has(up.id)) {
        seenText.add(up.id);
        const txt = (up.data.outputText || up.data.prompt || '').trim();
        if (txt) textParts.push(txt);
      }
      if (up.type === 'image' && !seenImgs.has(up.id)) {
        const asset =
          up.data.outputAssets?.find((a) => a.kind === 'image') ??
          up.data.inputAssets?.find((a) => a.kind === 'image');
        if (asset) {
          seenImgs.add(up.id);
          refImages.push({
            nodeId: up.id,
            label: up.data.label || asset.name,
            url: api.getAssetFileUrl(project?.id ?? '', asset),
          });
        }
      }
    }

    return { upstreamPrompt: textParts.join(' '), upstreamRefImages: refImages };
  }, [activeCanvas, id, project?.id]);

  // Latest captured thumbnail URL if any
  const latestThumbUrl = useMemo(() => {
    if (!project) return null;
    const snapPath =
      stage.snapshots?.[0]?.assetPath ??
      stage.cameras.find((c) => c.lastCapturePath)?.lastCapturePath ??
      nodeData.outputAssets?.find((a) => a.kind === 'image')?.relativePath;
    if (!snapPath) return null;
    return api.getAssetFileUrl(project.id, snapPath);
  }, [project, stage.snapshots, stage.cameras, nodeData.outputAssets]);

  const presetLabel = useMemo(() => {
    const pid = stage.presetId ?? 'interior-stage-room';
    const match = PRESET_SHORT_LABELS[pid];
    if (match) return isZh ? match.zh : match.en;
    return pid;
  }, [stage.presetId, isZh]);

  const lightingLabel = useMemo(() => {
    const key = stage.lightingPreset ?? 'studio';
    return isZh ? LIGHTING_LABELS[key].zh : LIGHTING_LABELS[key].en;
  }, [stage.lightingPreset, isZh]);

  const handleQuickSyncCameras = () => {
    if (!project) {
      pushToast(isZh ? '请先打开一个项目' : 'Open a project first', 'warning');
      return;
    }

    const capturedPins = stage.cameras.filter((c) => Boolean(c.lastCapturePath));
    if (capturedPins.length === 0) {
      openDirector3D(id);
      pushToast(
        isZh
          ? '已打开 3D 导演台，请确认机位后点击「批量同步全部机位」'
          : 'Opened 3D Director Desk — click Sync All Cams to capture pins',
        'info',
      );
      return;
    }

    setSyncing(true);
    try {
      const latestCanvas = useAppStore.getState().getActiveCanvas();
      const selfNode = latestCanvas?.nodes.find((n) => n.id === id);
      const originPos = selfNode?.position ?? { x: 140, y: 120 };
      const actorSummary = stage.actors.map((a) => a.label).join('、');

      let createdCount = 0;
      let updatedCount = 0;

      const nextCameras = stage.cameras.map((pin, idx) => {
        if (!pin.lastCapturePath) return pin;
        const assetRef: AssetRef = {
          id: `cam-ref-${pin.id}`,
          relativePath: pin.lastCapturePath,
          kind: 'image',
          category: 'scene',
          role: 'reference',
          name: `${pin.label}.png`,
          createdAt: new Date().toISOString(),
        };
        const basePrompt = isZh
          ? `严格保持 3D 片场「${pin.label}」机位构图、空间透视与人物站位${actorSummary ? `（${actorSummary}）` : ''}，精绘为电影级质感分镜画面`
          : `Preserve exact 3D stage "${pin.label}" camera framing and actor blocking${actorSummary ? ` (${actorSummary})` : ''}, render as cinematic film keyframe`;
        const promptText = upstreamPrompt ? `${basePrompt}\n${upstreamPrompt}` : basePrompt;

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
            connectFromId: id,
            position: { x: originPos.x + 420, y: originPos.y + idx * 240 },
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
          if (created) {
            for (const ref of upstreamRefImages) {
              connectNodes(ref.nodeId, created.id, 'out_image', 'ref_image');
            }
          }
          createdCount += 1;
        }
        return { ...pin, linkedNodeId };
      });

      updateNode(id, {
        status: 'completed',
        stage3d: { ...stage, cameras: nextCameras },
      });
      pushToast(
        isZh
          ? `已同步 ${capturedPins.length} 个机位到画布（新建 ${createdCount} / 刷新 ${updatedCount}）`
          : `Synced ${capturedPins.length} cameras (${createdCount} new, ${updatedCount} updated)`,
        'success',
      );
    } finally {
      setSyncing(false);
    }
  };

  const propsCount = stage.props?.length ?? 0;

  return (
    <div className="otv-stage3d-wrap">
      <NodeFrame id={id} nodeType="stage3d" data={nodeData} selected={selected} wide widthOverride={380}>
        {/* Connected Upstream Briefs & Ref Images */}
        {(upstreamPrompt || upstreamRefImages.length > 0) && (
          <div className="otv-node-inputs-strip nodrag nopan nowheel">
            {upstreamPrompt && (
              <span className="otv-node-input-chip" title={upstreamPrompt}>
                <RiFileTextLine size={11} aria-hidden="true" />
                <span>{isZh ? '已接入场景指令' : 'Scene Brief'}</span>
              </span>
            )}
            {upstreamRefImages.map((img) => (
              <span key={img.nodeId} className="otv-node-input-chip" title={img.label}>
                {img.url && (
                  <img src={img.url} alt={img.label} className="otv-node-input-thumb" />
                )}
                <span>{img.label}</span>
              </span>
            ))}
          </div>
        )}

        {/* Stylized Stage Preview / Latest Snapshot */}
        <div
          className="otv-stage3d-card-stage"
          onDoubleClick={(e) => {
            e.stopPropagation();
            openDirector3D(id);
          }}
          title={isZh ? '双击打开 3D 导演台' : 'Double-click to open 3D Director Desk'}
        >
          {latestThumbUrl ? (
            <img
              src={latestThumbUrl}
              alt={nodeData.label || '3D Stage'}
              className="otv-stage3d-card-thumb"
            />
          ) : (
            <div className="otv-stage3d-iso-placeholder">
              <svg
                viewBox="0 0 120 84"
                className="otv-stage3d-iso-svg"
                aria-hidden="true"
              >
                <polygon
                  points="60,12 104,32 60,52 16,32"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />
                <polygon
                  points="16,32 60,52 60,74 16,54"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  opacity="0.6"
                  strokeLinejoin="round"
                />
                <polygon
                  points="104,32 60,52 60,74 104,54"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  opacity="0.4"
                  strokeLinejoin="round"
                />
                <circle cx="48" cy="30" r="4.5" fill="currentColor" />
                <circle cx="72" cy="33" r="4.5" fill="currentColor" opacity="0.7" />
                <path
                  d="M84,22 L96,17 L96,27 Z"
                  fill="currentColor"
                  opacity="0.85"
                />
              </svg>
              <span className="otv-stage3d-iso-caption">
                {isZh ? '交互式 3D 虚拟片场' : 'Interactive 3D Stage'}
              </span>
            </div>
          )}

          <div className="otv-stage3d-hud-badge">
            <RiBox3Line size={11} aria-hidden="true" />
            <span>{presetLabel}</span>
          </div>

          <div className="otv-stage3d-preset-badge">
            <RiSunLine size={11} aria-hidden="true" />
            <span>{lightingLabel}</span>
          </div>
        </div>

        {/* Active Scene Stats */}
        <div className="otv-stage3d-stats-row nodrag nopan nowheel">
          <span>
            {isZh
              ? `${stage.actors.length} 角色 · ${stage.cameras.length} 机位 · ${propsCount} 道具`
              : `${stage.actors.length} Actors · ${stage.cameras.length} Cams · ${propsCount} Props`}
          </span>
          <span className={cn('otv-badge', stage.glbRelativePath && 'otv-badge-accent')}>
            <RiSparkling2Line size={10} aria-hidden="true" />
            <span>{stage.glbRelativePath ? (isZh ? '已载白模' : 'GLB Ready') : presetLabel}</span>
          </span>
        </div>

        {/* Primary Trigger: Open 3D Director Desk */}
        <div className="otv-stage3d-primary-row nodrag nopan nowheel">
          <Button
            type="button"
            variant="primary"
            size="sm"
            className="otv-stage3d-open-btn"
            onClick={() => {
              const pid = useAppStore.getState().activeProjectId;
              trackUiClick('stage3d', 'open_director_3d', {
                ...(pid ? { work_id: pid } : {}),
              });
              openDirector3D(id);
            }}
            data-testid="open-director-3d-btn"
            icon={<DirectorChairIcon size={13} />}
          >
            <span>{isZh ? '打开 3D 导演台' : 'Open 3D Director Desk'}</span>
          </Button>
        </div>

        {/* Quick Secondary Actions */}
        <div className="otv-stage3d-secondary-row nodrag nopan nowheel">
          <Button
            type="button"
            variant="secondary"
            size="xs"
            disabled={syncing || !project}
            onClick={() => {
              const pid = useAppStore.getState().activeProjectId;
              trackUiClick('stage3d', 'sync_cameras', {
                ...(pid ? { work_id: pid } : {}),
              });
              void handleQuickSyncCameras();
            }}
            icon={
              syncing ? (
                <RiLoader4Line size={12} className="otv-spin" aria-hidden="true" />
              ) : (
                <RiNodeTree size={12} aria-hidden="true" />
              )
            }
          >
            <span>{isZh ? '同步全部机位' : 'Sync All Cams'}</span>
          </Button>

          <Button
            type="button"
            variant="secondary"
            size="xs"
            onClick={() => {
              const pid = useAppStore.getState().activeProjectId;
              trackUiClick('stage3d', 'open_sculta', {
                trigger: 'stage3d_node',
                ...(pid ? { work_id: pid } : {}),
              });
              openModal('sculta-3d', stage.glbRelativePath);
            }}
            icon={<RiCodeSSlashLine size={12} aria-hidden="true" />}
          >
            <span>{isZh ? '建模代码' : 'Modeling Code'}</span>
          </Button>
        </div>
      </NodeFrame>
    </div>
  );
};

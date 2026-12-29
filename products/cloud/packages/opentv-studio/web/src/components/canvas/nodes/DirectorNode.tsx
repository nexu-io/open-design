import React, { useMemo, useState } from 'react';
import type { NodeProps } from '@xyflow/react';
import RiFileTextLine from 'open-design-ui/icons/file-text-line';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import type { AssetRef, CanvasNode, CanvasNodeData } from '@shared/types';
import { api } from '@/api/client';
import { cloudEnabled } from '@/api/cloud';
import { useAppStore } from '@/store/useAppStore';
import { NodeFrame } from './NodeFrame';

export const DirectorNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const nodeData = (data && typeof data === 'object' ? data : {}) as CanvasNodeData;
  const locale = useAppStore((s) => s.locale);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const project = useAppStore((s) => s.getActiveProject());
  const canvas = useAppStore((s) => s.getActiveCanvas());
  const runNode = useAppStore((s) => s.runNode);
  const updateNode = useAppStore((s) => s.updateNode);
  const extractEntities = useAppStore((s) => s.extractEntities);
  const [extracting, setExtracting] = useState(false);
  const isZh = locale === 'zh-CN';

  const isRunning = nodeData.status === 'running' || nodeData.status === 'queued';
  const shotCount = Array.isArray(nodeData.scriptShots) ? nodeData.scriptShots.length : 0;
  const entities = project?.entities ?? [];

  const { upstreamText, upstreamRefImages } = useMemo(() => {
    if (!canvas) {
      return {
        upstreamText: '',
        upstreamRefImages: [] as Array<{ nodeId: string; label: string; url: string }>,
      };
    }
    const byId = new Map<string, CanvasNode>(canvas.nodes.map((n) => [n.id, n]));
    const incoming = canvas.edges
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
      if ((up.type === 'image' || up.type === 'stage3d') && !seenImgs.has(up.id)) {
        seenImgs.add(up.id);
        const asset: AssetRef | undefined =
          up.data.outputAssets?.find((a) => a.kind === 'image') ??
          up.data.inputAssets?.find((a) => a.kind === 'image');
        refImages.push({
          nodeId: up.id,
          label: up.data.label || asset?.name || up.id,
          url: asset ? api.getAssetFileUrl(activeProjectId, asset) : '',
        });
      }
    }

    return { upstreamText: textParts.join('\n\n'), upstreamRefImages: refImages };
  }, [canvas, id, activeProjectId]);

  const handleExtract = async () => {
    const sourceText = nodeData.prompt?.trim() || nodeData.outputText?.trim() || upstreamText;
    if (!sourceText || extracting) return;
    setExtracting(true);
    try {
      await extractEntities({ text: sourceText, nodeId: id, createCharacterNodes: true });
    } finally {
      setExtracting(false);
    }
  };

  return (
    <NodeFrame
      id={id}
      nodeType="director"
      data={nodeData}
      selected={selected}
      wide
      eyebrowRight={shotCount > 0 ? (isZh ? `${shotCount} 镜` : `${shotCount} shots`) : undefined}
    >
      <textarea
        className="otv-node-clean-textarea nodrag nowheel"
        rows={3}
        value={nodeData.prompt ?? ''}
        onChange={(e) => updateNode(id, { prompt: e.target.value })}
        placeholder={
          isZh
            ? '输入故事创意或剧本大纲，自动拆解分镜…'
            : 'Describe your story premise to break down shots…'
        }
      />

      <Checkbox
        className="nodrag otv-director-auto-check"
        checked={nodeData.autoCreateWorkflow !== false}
        onChange={(e) => updateNode(id, { autoCreateWorkflow: e.target.checked })}
      >
        <span className="otv-muted">{isZh ? '自动搭建分镜工作流，保留已有分支' : 'Build shot workflow and keep existing branches'}</span>
      </Checkbox>

      {(upstreamText || upstreamRefImages.length > 0) && (
        <div className="otv-node-inputs-strip nodrag">
          {upstreamText && (
            <span className="otv-node-input-chip" title={upstreamText}>
              <RiFileTextLine size={11} aria-hidden="true" />
              <span>{isZh ? '已接入剧本/文本' : 'Text Brief'}</span>
            </span>
          )}
          {upstreamRefImages.map((img) => (
            <span key={img.nodeId} className="otv-node-input-chip" title={img.label}>
              {img.url && <img src={img.url} alt={img.label} className="otv-node-input-thumb" />}
              <span>{img.label}</span>
            </span>
          ))}
        </div>
      )}

      {entities.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-6)', flexWrap: 'wrap' }}>
          {entities.slice(0, 6).map((ent) => (
            <span key={ent.id} className="otv-node-entity-tag" title={ent.description}>
              {ent.name}
            </span>
          ))}
        </div>
      )}

      {cloudEnabled('CanvasDirector') ? (
        <div className="otv-node-footer-actions nodrag">
          <Button
            type="button"
            variant="primary"
            size="sm"
            loading={isRunning}
            onClick={() => void runNode(id, { autoCreateWorkflow: nodeData.autoCreateWorkflow !== false })}
            style={{ flex: '1 1 0', height: 32, fontSize: 'var(--od-text-sm)' }}
          >
            <span>{isZh ? '拆解分镜工作流' : 'Build Workflow'}</span>
          </Button>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={extracting}
            disabled={!nodeData.prompt?.trim() && !nodeData.outputText?.trim() && !upstreamText}
            style={{ flex: '0 0 auto', height: 32, fontSize: 'var(--od-text-xs)' }}
            onClick={() => void handleExtract()}
            title={isZh ? '提取角色三视图与场景设定' : 'Extract characters & scenes'}
          >
            <span>{isZh ? '提取角色' : 'Characters'}</span>
          </Button>
        </div>
      ) : (
        <div className="otv-muted" style={{ fontSize: 'var(--od-text-xs)', lineHeight: 1.5 }}>
          {isZh
            ? '云端分镜拆解与角色设定已统一由左侧 SuperAgent 执行，请直接在对话区输入需求。'
            : 'Storyboard breakdown and character extraction run through Super Agent on the left in cloud mode.'}
        </div>
      )}
    </NodeFrame>
  );
};

import React, { useState } from 'react';
import type { NodeProps } from '@xyflow/react';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiAlignLeft from 'open-design-ui/icons/align-left';
import RiArrowRightSLine from 'open-design-ui/icons/arrow-right-s-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiGroupLine from 'open-design-ui/icons/group-line';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import RiUserLine from 'open-design-ui/icons/user-line';
import { Button } from 'open-design-ui/button';
import type { CanvasNodeData, ScriptShot } from '@shared/types';
import { getMaterialCategoryIcon } from '@/components/common/MaterialVisualPreview';
import { cloudEnabled } from '@/api/cloud';
import { useAppStore } from '@/store/useAppStore';
import { NodeFrame } from './NodeFrame';

const STARTER_SCRIPT_ZH =
  '雨夜霓虹街头，侦探林夜撑伞回头看向暗巷深处，女黑客苏晚手握全息终端低声警告：“只有三分钟，数据马上销毁。”';
const STARTER_SCRIPT_EN =
  'On a neon-lit rainy street, Detective Lin Ye turns toward a dark alley as hacker Su Wan holds a glowing holo-pad: "Three minutes before the data wipes."';
const STARTER_CHAR_SCRIPT_ZH =
  '围绕冷峻侦探林夜与叛逆黑客苏晚的双人对手戏，设计 4 个连续分镜：建立环境、特写对视、道具交接与危机转折。';
const STARTER_CHAR_SCRIPT_EN =
  'Design 4 continuous shots around Detective Lin Ye and hacker Su Wan: establishing rain street, close-up eye contact, holo-drive handoff, and alarm reveal.';
const STARTER_DRAMA_SCRIPT_ZH =
  '短剧开篇强钩子：暴雨夜豪门客厅，林晚把离婚协议拍在桌上，推门而出的男主眼神震惊，3 个快节奏反转镜头。';
const STARTER_DRAMA_SCRIPT_EN =
  'Short-drama cold open: inside a storm-lit mansion, Lin Wan slams divorce papers onto the table as the stunned lead walks in—3 punchy reverse shots.';

export const ScriptNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const nodeData = (data && typeof data === 'object' ? data : {}) as CanvasNodeData;
  const locale = useAppStore((s) => s.locale);
  const project = useAppStore((s) => s.getActiveProject());
  const updateNode = useAppStore((s) => s.updateNode);
  const runNode = useAppStore((s) => s.runNode);
  const selectNode = useAppStore((s) => s.selectNode);
  const extractEntities = useAppStore((s) => s.extractEntities);
  const [extracting, setExtracting] = useState(false);
  const isZh = locale === 'zh-CN';

  const shots = Array.isArray(nodeData.scriptShots) ? nodeData.scriptShots : [];
  const entities = project?.entities ?? [];
  const promptTrim = (nodeData.prompt ?? '').trim();
  const outputTrim = (nodeData.outputText ?? '').trim();
  const showEmptyTry = shots.length === 0 && !promptTrim && !outputTrim;

  const handleExtract = async (overrideText?: string) => {
    const sourceText =
      overrideText?.trim() ||
      nodeData.prompt?.trim() ||
      nodeData.outputText?.trim() ||
      shots.map((s) => `${s.title}: ${s.visualPrompt || s.scene} ${s.dialogue ?? ''}`).join('\n');
    if (!sourceText.trim() || extracting) return;
    setExtracting(true);
    try {
      await extractEntities({ text: sourceText, nodeId: id, createCharacterNodes: true });
    } finally {
      setExtracting(false);
    }
  };

  const addShot = () => {
    const nextIndex = shots.length + 1;
    const newShot: ScriptShot = {
      id: `shot-${Date.now().toString(36)}`,
      index: nextIndex,
      title: isZh ? `镜头 ${nextIndex}` : `Shot ${nextIndex}`,
      scene: isZh ? '霓虹雨夜街头' : 'Neon street at night',
      camera: 'Medium Close-Up',
      visualPrompt: '',
      dialogue: '',
      durationSec: 5,
    };
    updateNode(id, { scriptShots: [...shots, newShot] });
  };

  const handleGenerateShotsFromScript = () => {
    const existing = nodeData.prompt?.trim();
    if (!existing) {
      const starter = isZh ? STARTER_SCRIPT_ZH : STARTER_SCRIPT_EN;
      updateNode(id, { prompt: starter });
      selectNode(id);
      return;
    }
    void runNode(id);
  };

  const handleQuickExtract = () => {
    const existing = nodeData.prompt?.trim() || nodeData.outputText?.trim();
    if (!existing) {
      const starter = isZh ? STARTER_SCRIPT_ZH : STARTER_SCRIPT_EN;
      updateNode(id, { prompt: starter });
      void handleExtract(starter);
      return;
    }
    void handleExtract(existing);
  };

  return (
    <NodeFrame
      id={id}
      nodeType="script"
      data={nodeData}
      selected={selected}
      wide={!showEmptyTry}
      mediaFrameless={showEmptyTry}
      widthOverride={showEmptyTry ? 292 : undefined}
      layoutSignature={showEmptyTry ? 'empty' : shots.length > 0 ? `shots-${shots.length}` : 'text'}
      eyebrowRight={shots.length > 0 ? (isZh ? `${shots.length} 镜` : `${shots.length} shots`) : undefined}
    >
      {shots.length > 0 ? (
        <div className="nodrag nowheel" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-6)', maxHeight: 224, overflowY: 'auto' }}>
          {shots.map((shot) => (
            <div key={shot.id} className="otv-shot-mini">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--od-space-6)', minWidth: 0 }}>
                <span
                  style={{
                    fontSize: 'var(--od-text-xs)',
                    fontWeight: 600,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                  title={`#${shot.index} ${shot.title}`}
                >
                  #{shot.index} {shot.title}
                </span>
                <span className="otv-subtle" style={{ fontSize: 'var(--od-text-xs)', flexShrink: 0 }}>
                  {shot.durationSec}s
                </span>
              </div>
              <span className="otv-muted" style={{ fontSize: 'var(--od-text-xs)', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                {shot.scene || shot.visualPrompt}
              </span>
              {shot.dialogue && (
                <span className="otv-subtle" style={{ fontSize: 'var(--od-text-xs)' }}>
                  “{shot.dialogue}”
                </span>
              )}
            </div>
          ))}
        </div>
      ) : showEmptyTry ? (
        <div className="otv-media-empty otv-media-empty-rich otv-script-empty-rich" style={{ minHeight: 236 }}>
          <div className="otv-empty-stage-center">
            <span className="otv-empty-stage-glyph" aria-hidden="true">
              <RiAlignLeft size={44} />
            </span>
          </div>

          <div className="otv-empty-try-section nodrag">
            <span className="otv-empty-try-kicker">{isZh ? '尝试：' : 'Try:'}</span>
            <div className="otv-empty-try-list">
              <Button
                type="button"
                variant="plain"
                size="xs"
                className="otv-empty-try-row"
                onClick={(e) => {
                  e.stopPropagation();
                  updateNode(id, { prompt: isZh ? STARTER_SCRIPT_ZH : STARTER_SCRIPT_EN });
                  selectNode(id);
                }}
              >
                <RiSparkling2Line size={13} aria-hidden="true" />
                <span className="otv-empty-try-label">
                  {isZh ? '剧本生成分镜脚本' : 'Script to Storyboard'}
                </span>
                <RiArrowRightSLine size={12} className="otv-empty-try-arrow" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="plain"
                size="xs"
                className="otv-empty-try-row"
                onClick={(e) => {
                  e.stopPropagation();
                  updateNode(id, { prompt: isZh ? STARTER_CHAR_SCRIPT_ZH : STARTER_CHAR_SCRIPT_EN });
                  selectNode(id);
                }}
              >
                <RiUserLine size={13} aria-hidden="true" />
                <span className="otv-empty-try-label">
                  {isZh ? '角色生成分镜脚本' : 'Character to Storyboard'}
                </span>
                <RiArrowRightSLine size={12} className="otv-empty-try-arrow" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="plain"
                size="xs"
                className="otv-empty-try-row"
                onClick={(e) => {
                  e.stopPropagation();
                  updateNode(id, { prompt: isZh ? STARTER_DRAMA_SCRIPT_ZH : STARTER_DRAMA_SCRIPT_EN });
                  selectNode(id);
                }}
              >
                <RiFilmLine size={13} aria-hidden="true" />
                <span className="otv-empty-try-label">
                  {isZh ? '构思微剧分镜脚本' : 'Micro-Drama Storyboard'}
                </span>
                <RiArrowRightSLine size={12} className="otv-empty-try-arrow" aria-hidden="true" />
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <textarea
            className="otv-node-clean-textarea nodrag nowheel"
            rows={4}
            value={nodeData.prompt ?? ''}
            onChange={(e) => updateNode(id, { prompt: e.target.value })}
            placeholder={
              isZh
                ? '描述剧情片段、故事，为你生成分镜脚本…'
                : 'Describe a story beat or plot to generate a storyboard script…'
            }
          />

          {outputTrim && outputTrim !== promptTrim && (
            <div className="otv-node-output-note nodrag nowheel">
              {nodeData.outputText}
            </div>
          )}

          <div className="otv-empty-try-list nodrag">
            <Button
              type="button"
              variant="plain"
              size="xs"
              className="otv-empty-try-row"
              onClick={(e) => {
                e.stopPropagation();
                handleGenerateShotsFromScript();
              }}
            >
              <RiSparkling2Line size={13} aria-hidden="true" />
              <span className="otv-empty-try-label">
                {isZh ? '生成分镜脚本文本' : 'Generate Script Text'}
              </span>
              <RiArrowRightSLine size={12} className="otv-empty-try-arrow" aria-hidden="true" />
            </Button>

            <Button
              type="button"
              variant="plain"
              size="xs"
              className="otv-empty-try-row"
              onClick={(e) => {
                e.stopPropagation();
                addShot();
              }}
            >
              <RiAddLine size={13} aria-hidden="true" />
              <span className="otv-empty-try-label">
                {isZh ? '手动添加分镜' : 'Add Shot Manually'}
              </span>
              <RiArrowRightSLine size={12} className="otv-empty-try-arrow" aria-hidden="true" />
            </Button>

            {cloudEnabled('CanvasDirector') && (
              <Button
                type="button"
                variant="plain"
                size="xs"
                className="otv-empty-try-row"
                loading={extracting}
                onClick={(e) => {
                  e.stopPropagation();
                  handleQuickExtract();
                }}
              >
                {!extracting && getMaterialCategoryIcon('character', 13)}
                <span className="otv-empty-try-label">
                  {isZh ? '提取角色设定' : 'Extract Character Sheet'}
                </span>
                <RiArrowRightSLine size={12} className="otv-empty-try-arrow" aria-hidden="true" />
              </Button>
            )}
          </div>
        </>
      )}

      {entities.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-4)', flexWrap: 'wrap' }}>
          {entities.slice(0, 6).map((ent) => (
            <span
              key={ent.id}
              className="otv-node-entity-tag"
              title={ent.description}
            >
              {ent.name}
            </span>
          ))}
        </div>
      )}

      {shots.length > 0 && (
        <div className="otv-node-footer-actions nodrag">
          <Button type="button" variant="secondary" size="sm" onClick={addShot} style={{ flex: '1 1 0', height: 32 }}>
            <RiAddLine size={12} aria-hidden="true" />
            <span>{isZh ? `添加分镜 (${shots.length})` : `Add Shot (${shots.length})`}</span>
          </Button>
          {cloudEnabled('CanvasDirector') && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={extracting}
              style={{ flex: '0 0 auto', height: 32 }}
              onClick={() => void handleExtract()}
            >
              {!extracting && <RiGroupLine size={12} aria-hidden="true" />}
              <span>{isZh ? '提取角色' : 'Entities'}</span>
            </Button>
          )}
        </div>
      )}
    </NodeFrame>
  );
};

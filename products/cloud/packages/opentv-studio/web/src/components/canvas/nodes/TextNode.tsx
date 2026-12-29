import React, { useEffect, useRef, useState } from 'react';
import type { NodeProps } from '@xyflow/react';
import RiAlignLeft from 'open-design-ui/icons/align-left';
import RiArrowRightSLine from 'open-design-ui/icons/arrow-right-s-line';
import RiEditLine from 'open-design-ui/icons/edit-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiImageLine from 'open-design-ui/icons/image-line';
import RiMusic2Line from 'open-design-ui/icons/music-2-line';
import { Button } from 'open-design-ui/button';
import type { CanvasNodeData } from '@shared/types';
import { useAppStore } from '@/store/useAppStore';
import { NodeFrame } from './NodeFrame';

const TEXT_STARTERS = {
  t2v: {
    zh: '雨夜霓虹街头，一辆复古跑车驶过积水路面，镜头低角度跟拍，霓虹倒影在柏油路面上闪烁。',
    en: 'On a rainy neon-lit street, a vintage sports car glides across wet asphalt in a low-angle tracking shot, neon reflections shimmering.',
  },
  img2prompt: {
    zh: '请根据参考图片的构图、光影、服装材质与人物神态，反推一段可用于视频生成的精细视觉提示词。',
    en: 'Analyze the reference image composition, lighting, wardrobe texture, and expression into a detailed visual generation prompt.',
  },
  t2m: {
    zh: '悬疑氛围的电影配乐，低沉大提琴铺底，搭配克制的脉冲电子合成器与雨滴般清脆的钢琴点缀。',
    en: 'Atmospheric suspense score with deep cello sustains, subtle pulsing synth bass, and delicate raindrop-like piano accents.',
  },
} as const;

export const TextNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const nodeData = (data && typeof data === 'object' ? data : {}) as CanvasNodeData;
  const locale = useAppStore((s) => s.locale);
  const updateNode = useAppStore((s) => s.updateNode);
  const selectNode = useAppStore((s) => s.selectNode);
  const [editing, setEditing] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isZh = locale === 'zh-CN';

  const promptTrim = (nodeData.prompt ?? '').trim();
  const outputTrim = (nodeData.outputText ?? '').trim();
  const showOutput = Boolean(outputTrim && outputTrim !== promptTrim && !promptTrim.includes(outputTrim));
  const showEmptyTry = !promptTrim && !outputTrim && !editing;

  useEffect(() => {
    if (editing) {
      textareaRef.current?.focus();
    }
  }, [editing]);

  const applyStarter = (text: string) => {
    updateNode(id, { prompt: text });
    setEditing(true);
    selectNode(id);
  };

  return (
    <NodeFrame
      id={id}
      nodeType="text"
      data={nodeData}
      selected={selected}
      mediaFrameless={showEmptyTry}
      widthOverride={showEmptyTry ? 292 : 380}
      layoutSignature={showEmptyTry ? 'empty' : 'editor'}
    >
      {showEmptyTry ? (
        <div className="otv-media-empty otv-media-empty-rich otv-text-empty-rich" style={{ minHeight: 244 }}>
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
                  setEditing(true);
                  selectNode(id);
                }}
              >
                <RiEditLine size={13} aria-hidden="true" />
                <span className="otv-empty-try-label">{isZh ? '自己编写内容' : 'Write your own'}</span>
                <RiArrowRightSLine size={12} className="otv-empty-try-arrow" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="plain"
                size="xs"
                className="otv-empty-try-row"
                onClick={(e) => {
                  e.stopPropagation();
                  applyStarter(isZh ? TEXT_STARTERS.t2v.zh : TEXT_STARTERS.t2v.en);
                }}
              >
                <RiFilmLine size={13} aria-hidden="true" />
                <span className="otv-empty-try-label">{isZh ? '文生视频' : 'Text to Video'}</span>
                <RiArrowRightSLine size={12} className="otv-empty-try-arrow" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="plain"
                size="xs"
                className="otv-empty-try-row"
                onClick={(e) => {
                  e.stopPropagation();
                  applyStarter(isZh ? TEXT_STARTERS.img2prompt.zh : TEXT_STARTERS.img2prompt.en);
                }}
              >
                <RiImageLine size={13} aria-hidden="true" />
                <span className="otv-empty-try-label">{isZh ? '图片反推提示词' : 'Image to Prompt'}</span>
                <RiArrowRightSLine size={12} className="otv-empty-try-arrow" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="plain"
                size="xs"
                className="otv-empty-try-row"
                onClick={(e) => {
                  e.stopPropagation();
                  applyStarter(isZh ? TEXT_STARTERS.t2m.zh : TEXT_STARTERS.t2m.en);
                }}
              >
                <RiMusic2Line size={13} aria-hidden="true" />
                <span className="otv-empty-try-label">{isZh ? '文字生音乐' : 'Text to Music'}</span>
                <RiArrowRightSLine size={12} className="otv-empty-try-arrow" aria-hidden="true" />
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <textarea
            ref={textareaRef}
            className="otv-node-clean-textarea nodrag nowheel"
            rows={5}
            value={nodeData.prompt ?? ''}
            onChange={(e) => updateNode(id, { prompt: e.target.value })}
            onBlur={() => {
              if (!nodeData.prompt?.trim() && !nodeData.outputText?.trim()) {
                setEditing(false);
              }
            }}
            placeholder={
              isZh
                ? '描述你想要的故事、场景或角色设定。例如：一个来自未来的机器人，在城市屋顶看日落…'
                : 'Describe your story, scene, or character. e.g. A futuristic robot watching the sunset on a rooftop…'
            }
          />
          {showOutput && (
            <div className="otv-node-output-note nodrag nowheel">
              {nodeData.outputText}
            </div>
          )}
        </>
      )}
    </NodeFrame>
  );
};

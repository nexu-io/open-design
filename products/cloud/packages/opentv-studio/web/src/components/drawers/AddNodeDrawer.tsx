import React, { useMemo, useState } from 'react';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiBookmarkLine from 'open-design-ui/icons/bookmark-line';
import RiBox3Line from 'open-design-ui/icons/box-3-line';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiFileList3Line from 'open-design-ui/icons/file-list-3-line';
import RiFileTextLine from 'open-design-ui/icons/file-text-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiImageLine from 'open-design-ui/icons/image-line';
import RiMusic2Line from 'open-design-ui/icons/music-2-line';
import RiMegaphoneLine from 'open-design-ui/icons/megaphone-line';
import RiTimelineView from 'open-design-ui/icons/timeline-view';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { isAgentExposedSnippet } from '@shared/subgraph-snippet';
import type { NodeType } from '@shared/types';
import { cloudEnabled } from '@/api/cloud';
import { useAppStore } from '@/store/useAppStore';
import { trackUiClick } from '@/tracking/tracert';
import { OPENTV_NODE_TYPE_MIME } from '@/utils/canvasDrop';
import { FloatingDrawerShell } from './FloatingDrawerShell';

interface NodeMenuItem {
  type: NodeType;
  labelZh: string;
  labelEn: string;
  descZh: string;
  descEn: string;
  isNew?: boolean;
  icon: React.ReactNode;
}

export const LIBTV_NODE_MENU: NodeMenuItem[] = [
  {
    type: 'text',
    labelZh: '文本',
    labelEn: 'Text',
    descZh: '故事大纲、角色设定或提示词模板',
    descEn: 'Story premise, character bio or prompt',
    icon: <RiFileTextLine size={16} aria-hidden="true" />,
  },
  {
    type: 'script',
    labelZh: '脚本',
    labelEn: 'Script',
    descZh: '结构化分镜脚本（镜头/台词/时长）',
    descEn: 'Structured shotlist with camera & dialogue',
    isNew: true,
    icon: <RiFileList3Line size={16} aria-hidden="true" />,
  },
  {
    type: 'image',
    labelZh: '图片',
    labelEn: 'Image',
    descZh: '文生图 / 图生图 / 关键帧与漫剧分格',
    descEn: 'Text-to-image, edit & keyframes',
    icon: <RiImageLine size={16} aria-hidden="true" />,
  },
  {
    type: 'video',
    labelZh: '视频',
    labelEn: 'Video',
    descZh: '首帧/首尾帧/参考图生视频 (H3 / HappyWan)',
    descEn: 'I2V, first/last frame, ref2v ($0.015/s)',
    icon: <RiFilmLine size={16} aria-hidden="true" />,
  },
  {
    type: 'stage3d',
    labelZh: '3D 导演台',
    labelEn: '3D Director Stage',
    descZh: '3D 空间搭景、角色走位与多机位抓帧',
    descEn: '3D set blocking, actor posing & multi-cam shots',
    isNew: true,
    icon: <RiBox3Line size={16} aria-hidden="true" />,
  },
  {
    type: 'editor',
    labelZh: '剪辑器',
    labelEn: 'Editor',
    descZh: '多轨时间线可视化剪辑、字幕与成片导出',
    descEn: 'Multi-track timeline NLE, subtitles & export',
    isNew: true,
    icon: <RiTimelineView size={16} aria-hidden="true" />,
  },
  {
    type: 'audio',
    labelZh: '音频',
    labelEn: 'Audio',
    descZh: '角色配音 TTS、音效 SFX 与背景音乐 BGM',
    descEn: 'Voiceover TTS, SFX & BGM generation',
    icon: <RiMusic2Line size={16} aria-hidden="true" />,
  },
  {
    type: 'director',
    labelZh: 'AI 分镜导演',
    labelEn: 'AI Storyboard Director',
    descZh: 'LLM 一键拆解分镜并自动搭建节点流',
    descEn: 'Break script into shots & auto-wire DAG',
    icon: <RiMegaphoneLine size={16} aria-hidden="true" />,
  },
];

export const AddNodeDrawer: React.FC = () => {
  const locale = useAppStore((s) => s.locale);
  const drawerPinned = useAppStore((s) => s.drawerPinned);
  const templates = useAppStore((s) => s.templates);
  const addNode = useAppStore((s) => s.addNode);
  const insertTemplateSubgraph = useAppStore((s) => s.insertTemplateSubgraph);
  const deleteTemplate = useAppStore((s) => s.deleteTemplate);
  const setActiveDrawer = useAppStore((s) => s.setActiveDrawer);
  const isZh = locale === 'zh-CN';
  const [snippetQuery, setSnippetQuery] = useState('');
  const [insertingId, setInsertingId] = useState<string | null>(null);

  const customSnippets = useMemo(
    () => templates.filter((tpl) => tpl.source === 'custom'),
    [templates],
  );
  const filteredSnippets = useMemo(() => {
    const q = snippetQuery.trim().toLowerCase();
    if (!q) return customSnippets;
    return customSnippets.filter((tpl) =>
      `${tpl.name} ${tpl.description} ${(tpl.tags ?? []).join(' ')}`.toLowerCase().includes(q),
    );
  }, [customSnippets, snippetQuery]);

  const handleInsertSnippet = async (templateId: string) => {
    if (insertingId) return;
    setInsertingId(templateId);
    try {
      if (document.querySelector('.otv-flow-wrap') !== null) {
        useAppStore.getState().uiEvents.dispatchEvent(
          new CustomEvent('opentv:insert-template-subgraph', { detail: { templateId } }),
        );
      } else {
        await insertTemplateSubgraph(templateId);
      }
      if (!drawerPinned) {
        setActiveDrawer(null);
      }
    } finally {
      setInsertingId(null);
    }
  };

  const handleAdd = (type: NodeType) => {
    const pid = useAppStore.getState().activeProjectId;
    trackUiClick('canvas_create', 'add_node', {
      option_value: type,
      trigger: 'left_rail',
      ...(pid ? { work_id: pid } : {}),
    });
    useAppStore.getState().uiEvents.dispatchEvent(new CustomEvent('opentv:add-node-center', { detail: { nodeType: type } }));
    if (document.querySelector('.otv-flow-wrap') === null) {
      addNode(type);
    }
    if (!drawerPinned) {
      setActiveDrawer(null);
    }
  };

  const visibleMenu = LIBTV_NODE_MENU.filter((item) => {
    if (item.type === 'stage3d' && !cloudEnabled('Sculta3D')) return false;
    if (item.type === 'director' && !cloudEnabled('CanvasDirector')) return false;
    return true;
  });

  return (
    <FloatingDrawerShell
      ariaLabel={isZh ? '添加节点' : 'Add Node'}
      title={isZh ? '添加节点' : 'Add Node'}
    >
      <div className="otv-subtle otv-drawer-hint">
        {isZh
          ? '点击任意节点添加到画布中心，或拖拽到画布指定位置。'
          : 'Click to place at canvas center, or drag onto canvas.'}
      </div>

      <div className="otv-drawer-stack">
        {visibleMenu.map((item) => (
          <Button
            key={item.type}
            type="button"
            variant="plain"
            className="otv-menu-node-item"
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData(OPENTV_NODE_TYPE_MIME, item.type);
              e.dataTransfer.effectAllowed = 'copy';
            }}
            onClick={() => handleAdd(item.type)}
          >
            <div className="otv-menu-item-lead">
              <span className="otv-menu-node-icon">{item.icon}</span>
              <div className="otv-menu-item-copy">
                <div className="otv-menu-item-title-row">
                  <span className="otv-menu-item-title">
                    {isZh ? item.labelZh : item.labelEn}
                  </span>
                  {item.isNew && (
                    <span className="otv-badge otv-drawer-badge-sm">NEW</span>
                  )}
                </div>
                <span className="otv-muted otv-menu-item-desc">
                  {isZh ? item.descZh : item.descEn}
                </span>
              </div>
            </div>
            <RiAddLine size={14} className="otv-subtle otv-menu-item-plus" aria-hidden="true" />
          </Button>
        ))}
      </div>

      <div className="otv-drawer-snippets" data-testid="add-node-snippets-section">
        <div className="otv-drawer-snippets-head">
          <span className="otv-drawer-snippets-title">
            <RiBookmarkLine size={13} aria-hidden="true" />
            {isZh ? '自定义工作流片段 / 技能' : 'Custom Workflow Snippets'}
          </span>
          {customSnippets.length > 0 && (
            <span className="otv-badge otv-drawer-badge-sm">{customSnippets.length}</span>
          )}
        </div>

        {customSnippets.length > 3 && (
          <Input
            type="search"
            size="small"
            className="otv-drawer-snippet-search"
            placeholder={isZh ? '搜索片段或技能…' : 'Search snippets…'}
            value={snippetQuery}
            onChange={(e) => setSnippetQuery(e.target.value)}
          />
        )}

        {filteredSnippets.length === 0 ? (
          <div className="otv-subtle otv-drawer-hint">
            {customSnippets.length === 0
              ? (isZh
                ? '在画布框选 2 个以上节点后点「存为片段」，即可在此一键插入复用。'
                : 'Select 2+ nodes on canvas and click Save Snippet to reuse them here.')
              : (isZh ? '未找到匹配的自定义片段' : 'No matching snippets')}
          </div>
        ) : (
          <div className="otv-drawer-stack">
            {filteredSnippets.map((tpl) => {
              const count = tpl.nodeCount ?? tpl.nodes.length;
              const isSkill = isAgentExposedSnippet(tpl);
              return (
                <div key={tpl.id} className="otv-drawer-snippet-row">
                  <Button
                    type="button"
                    variant="plain"
                    className="otv-menu-node-item otv-drawer-snippet-btn"
                    data-testid={`insert-snippet-${tpl.id}`}
                    disabled={insertingId === tpl.id}
                    onClick={() => void handleInsertSnippet(tpl.id)}
                  >
                    <div className="otv-menu-item-lead">
                      <span className="otv-menu-node-icon">
                        <RiBookmarkLine size={15} aria-hidden="true" />
                      </span>
                      <div className="otv-menu-item-copy">
                        <div className="otv-menu-item-title-row">
                          <span className="otv-menu-item-title" title={tpl.name}>{tpl.name}</span>
                          {isSkill && (
                            <span className="otv-badge otv-drawer-badge-sm">
                              {isZh ? '技能' : 'SKILL'}
                            </span>
                          )}
                        </div>
                        <span className="otv-muted otv-menu-item-desc">
                          {isZh ? `${count} 个节点 · 一键插入画布` : `${count} nodes · Insert into canvas`}
                        </span>
                      </div>
                    </div>
                    <RiAddLine size={14} className="otv-subtle otv-menu-item-plus" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    aria-label={isZh ? `删除片段 ${tpl.name}` : `Delete snippet ${tpl.name}`}
                    icon={<RiDeleteBinLine size={13} />}
                    onClick={() => void deleteTemplate(tpl.id)}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </FloatingDrawerShell>
  );
};

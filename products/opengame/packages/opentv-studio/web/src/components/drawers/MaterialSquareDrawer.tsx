import React, { useMemo, useState } from 'react';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiUserAddLine from 'open-design-ui/icons/user-add-line';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import {
  getMaterialPresetAllSnippets,
  getMaterialPresetPromptSnippet,
  MATERIAL_CATEGORY_TABS,
  OFFICIAL_MATERIAL_PRESETS,
} from '@shared/material-presets';
import {
  addNodeStylePreset,
  appendPresetPromptSnippet,
  getAllSelectedPresetIds,
  supportsVisualPresets,
} from '@shared/node-presets';
import type { MaterialCategory, MaterialPreset } from '@shared/types';
import { MaterialVisualPreview } from '@/components/common/MaterialVisualPreview';
import { useAppStore } from '@/store/useAppStore';
import { useI18n } from '@/store/useI18n';
import { OPENTV_PRESET_MIME } from '@/utils/canvasDrop';
import { FloatingDrawerShell } from './FloatingDrawerShell';

export const MaterialSquareDrawer: React.FC = () => {
  const locale = useAppStore((s) => s.locale);
  const userPresets = useAppStore((s) => s.userPresets);
  const selectedNodeId = useAppStore((s) => s.selectedNodeId);
  const canvas = useAppStore((s) => s.getActiveCanvas());
  const addNode = useAppStore((s) => s.addNode);
  const updateNode = useAppStore((s) => s.updateNode);
  const addUserPreset = useAppStore((s) => s.addUserPreset);
  const deleteUserPreset = useAppStore((s) => s.deleteUserPreset);
  const pushToast = useAppStore((s) => s.pushToast);

  const [category, setCategory] = useState<MaterialCategory>('character');
  const [sourceFilter, setSourceFilter] = useState<'official' | 'user'>('official');
  const [creatingChar, setCreatingChar] = useState(false);

  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newAppearance, setNewAppearance] = useState('');
  const [newWardrobe, setNewWardrobe] = useState('');
  const [newVoice, setNewVoice] = useState('');

  const isZh = locale === 'zh-CN';
  const translations = useI18n();
  const selectedNode = canvas?.nodes.find((n) => n.id === selectedNodeId);
  const presetTargetNode =
    selectedNode && supportsVisualPresets(selectedNode.type) ? selectedNode : undefined;

  const presets = useMemo(() => {
    const base = sourceFilter === 'official' ? OFFICIAL_MATERIAL_PRESETS : userPresets;
    return base.filter((p) => p.category === category);
  }, [sourceFilter, userPresets, category]);

  const applyPreset = (preset: MaterialPreset) => {
    const localizedSnippet = getMaterialPresetPromptSnippet(preset, locale);
    const localizedName = isZh ? preset.name : preset.nameEn;
    if (presetTargetNode) {
      const { presets: nextPresets, added } = addNodeStylePreset(
        presetTargetNode.data.presets,
        preset.category,
        preset.id,
      );
      const allPresets = [...OFFICIAL_MATERIAL_PRESETS, ...userPresets];
      const presetById = new Map(allPresets.map((p) => [p.id, p]));
      const protectedSnippets = getAllSelectedPresetIds(presetTargetNode.data.presets)
        .flatMap((id) => {
          const item = presetById.get(id);
          return item ? getMaterialPresetAllSnippets(item) : [];
        })
        .filter((s) => s.length > 0 && s !== localizedSnippet);
      const nextPrompt = appendPresetPromptSnippet(
        presetTargetNode.data.prompt,
        localizedSnippet,
        protectedSnippets,
      );

      updateNode(
        presetTargetNode.id,
        {
          presets: nextPresets,
          prompt: nextPrompt,
          ...(added && preset.aspectHint ? { aspectRatio: preset.aspectHint } : {}),
        },
        true,
        true,
      );
      pushToast(
        isZh
          ? `已将「${preset.name}」应用到 ${presetTargetNode.data.label}`
          : `Applied "${preset.nameEn}" to ${presetTargetNode.data.label}`,
        'success',
      );
      return;
    }

    const targetType = preset.category === 'character' ? 'image' : 'text';
    const { presets: initialPresets } = addNodeStylePreset(undefined, preset.category, preset.id);
    addNode(targetType, {
      data: {
        label: preset.category === 'character' ? `${isZh ? '角色' : 'Character'}: ${localizedName}` : localizedName,
        prompt: localizedSnippet,
        aspectRatio: preset.aspectHint ?? '9:16',
        presets: initialPresets,
      },
    });
    pushToast(
      isZh ? `已在画布创建「${preset.name}」参考节点` : `Created reference node for "${preset.nameEn}"`,
      'success',
    );
  };

  const handleCreatePreset = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const promptSnippet = [newAppearance.trim(), newWardrobe.trim(), newDesc.trim()].filter(Boolean).join(', ');
    addUserPreset({
      category,
      name: newName.trim(),
      nameEn: newName.trim(),
      description: newDesc.trim() || (isZh ? '自定义创作预设' : 'Custom creative preset'),
      promptSnippet: promptSnippet || newName.trim(),
      tags: [isZh ? '我的预设' : 'Custom'],
      aspectHint: '9:16',
      ...(category === 'character'
        ? {
            characterSheet: {
              appearance: newAppearance.trim() || newName.trim(),
              wardrobe: newWardrobe.trim() || 'Default outfit',
              voiceStyle: newVoice.trim() || undefined,
            },
          }
        : {}),
    });
    setNewName('');
    setNewDesc('');
    setNewAppearance('');
    setNewWardrobe('');
    setNewVoice('');
    setCreatingChar(false);
    setSourceFilter('user');
    pushToast(isZh ? '已保存到我的预设' : 'Saved to My Presets', 'success');
  };

  return (
    <FloatingDrawerShell
      ariaLabel={isZh ? '素材广场' : 'Material Square'}
      title={isZh ? '素材广场' : 'Material Square'}
      expandable
    >
      <Tabs
        variant="line"
        size="sm"
        className="otv-od-tabs-scroll"
        value={category}
        onValueChange={(value) => setCategory(value as MaterialCategory)}
      >
        <TabsList aria-label={isZh ? '素材分类' : 'Material categories'}>
          <TabsIndicator />
          {MATERIAL_CATEGORY_TABS.map((tab) => (
            <TabsTrigger key={tab.id} value={tab.id} className="px-2">
              {isZh ? tab.label : tab.labelEn}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <div className="otv-drawer-row-between">
        <Tabs
          variant="pill"
          size="sm"
          value={sourceFilter}
          onValueChange={(value) => setSourceFilter(value as 'user' | 'official')}
          className="flex-1 min-w-0"
        >
          <TabsList className="w-full" aria-label={isZh ? '预设来源' : 'Preset source'}>
            <TabsIndicator />
            <TabsTrigger value="user" className="flex-1">
              {isZh ? '我的' : 'Mine'} ({userPresets.filter((p) => p.category === category).length})
            </TabsTrigger>
            <TabsTrigger value="official" className="flex-1">
              {isZh ? '官方预设' : 'Official'}
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <Button
          type="button"
          variant="primary"
          size="sm"
          className="gap-1 px-2.5"
          icon={
            category === 'character' ? (
              <RiUserAddLine size={13} aria-hidden="true" />
            ) : (
              <RiAddLine size={13} aria-hidden="true" />
            )
          }
          onClick={() => setCreatingChar((v) => !v)}
        >
          <span>{category === 'character' ? (isZh ? '创建角色' : 'New Role') : isZh ? '新建' : 'New'}</span>
        </Button>
      </div>

      {creatingChar && (
        <form onSubmit={handleCreatePreset} className="otv-card otv-card-pad otv-material-form">
          <div className="otv-material-form-title">
            {category === 'character'
              ? isZh
                ? '新建角色设定卡'
                : 'Create Character Sheet'
              : isZh
                ? '新建自定义预设'
                : 'Create Custom Preset'}
          </div>
          <Input
            placeholder={isZh ? '名称（如：沈清 · 赛博剑客）' : 'Preset name'}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            required
          />
          {category === 'character' && (
            <>
              <Input
                placeholder={isZh ? '外貌特征（英文/中文提示词）' : 'Appearance prompt'}
                value={newAppearance}
                onChange={(e) => setNewAppearance(e.target.value)}
              />
              <Input
                placeholder={isZh ? '服装道具（如：玄黑金纹风衣）' : 'Wardrobe details'}
                value={newWardrobe}
                onChange={(e) => setNewWardrobe(e.target.value)}
              />
              <Input
                placeholder={isZh ? '音色风格（可选）' : 'Voice style (optional)'}
                value={newVoice}
                onChange={(e) => setNewVoice(e.target.value)}
              />
            </>
          )}
          <textarea
            className="otv-textarea"
            rows={2}
            placeholder={isZh ? '描述与补充提示词...' : 'Description & prompt snippet...'}
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
          />
          <div className="otv-drawer-row-end">
            <Button type="button" variant="ghost" size="xs" onClick={() => setCreatingChar(false)}>
              {isZh ? '取消' : 'Cancel'}
            </Button>
            <Button type="submit" variant="primary" size="xs">
              {isZh ? '保存' : 'Save'}
            </Button>
          </div>
        </form>
      )}

      <div className="otv-subtle otv-drawer-hint">
        {presetTargetNode
          ? translations.workspace.materialApplyToNode.replace('{label}', presetTargetNode.data.label)
          : translations.workspace.materialCreateReferenceNode}
      </div>

      {presets.length === 0 ? (
        <div className="otv-muted otv-drawer-empty">
          {isZh ? '该分类暂无自定义预设，点击上方按钮创建一个。' : 'No custom presets here yet.'}
        </div>
      ) : (
        <div className="otv-material-grid">
          {presets.map((preset) => (
            <div
              key={preset.id}
              className="otv-material-card"
              role="button"
              tabIndex={0}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(OPENTV_PRESET_MIME, JSON.stringify(preset));
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onClick={() => applyPreset(preset)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  applyPreset(preset);
                }
              }}
            >
              <div className="otv-material-card-visual">
                <MaterialVisualPreview preset={preset} category={category} variant="card" />
                {preset.source === 'user' && (
                  <div className="otv-material-card-actions">
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      aria-label={isZh ? '删除预设' : 'Delete preset'}
                      icon={<RiDeleteBinLine size={12} aria-hidden="true" />}
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteUserPreset(preset.id);
                      }}
                    />
                  </div>
                )}
              </div>

              <div className="otv-material-card-body">
                <span className="otv-material-card-title" title={isZh ? preset.name : preset.nameEn}>
                  {isZh ? preset.name : preset.nameEn}
                </span>
                <span className="otv-material-card-desc">
                  {preset.characterSheet ? preset.characterSheet.wardrobe : preset.description}
                </span>
                <div className="otv-material-card-tags">
                  {preset.tags.slice(0, 2).map((tag) => (
                    <span key={tag} className="otv-badge otv-drawer-badge-sm">
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </FloatingDrawerShell>
  );
};

import React, { useMemo } from 'react';
import RiCheckLine from 'open-design-ui/icons/check-line';
import { Button } from 'open-design-ui/button';
import { cn } from 'open-design-ui/cn';
import { MATERIAL_CATEGORY_TABS, QUICK_PROMPT_TEMPLATES } from '@shared/material-presets';
import type { MaterialCategory, MaterialPreset } from '@shared/types';
import { useI18n } from '@/store/useI18n';
import { MaterialVisualPreview } from '../common/MaterialVisualPreview';

export type PresetsPopoverTab = MaterialCategory | 'quick';

export interface DockPresetsPopoverContentProps {
  activeTab: PresetsPopoverTab;
  locale: string;
  allPresets: readonly MaterialPreset[];
  categoryCounts: Record<MaterialCategory, number>;
  activePresetCount: number;
  promptValue: string;
  isPresetSelected: (preset: MaterialPreset) => boolean;
  onSelectTab?: (tab: PresetsPopoverTab) => void;
  onSelectPreset: (preset: MaterialPreset) => void;
  onSelectQuickPrompt: (prompt: string) => void;
  onClearPresets: (category?: MaterialCategory) => void;
}

function pickLocalizedText(locale: string, zhText: string, enText: string): string {
  const localizedByKey: Record<string, string> = {
    'zh-CN': zhText,
    'en-US': enText,
  };
  return localizedByKey[locale] ?? enText;
}

export const DockPresetsPopoverContent: React.FC<DockPresetsPopoverContentProps> = ({
  activeTab,
  locale,
  allPresets,
  categoryCounts,
  activePresetCount,
  promptValue,
  isPresetSelected,
  onSelectTab,
  onSelectPreset,
  onSelectQuickPrompt,
  onClearPresets,
}) => {
  const translations = useI18n();

  const matchedQuickPromptId = useMemo(() => {
    const trimmed = promptValue.trim();
    if (!trimmed) return null;
    const match = QUICK_PROMPT_TEMPLATES.find((tpl) => {
      const tplText = tpl.prompt.trim();
      return trimmed === tplText || trimmed.includes(tplText);
    });
    return match?.id ?? null;
  }, [promptValue]);

  const activeCategoryTab: MaterialCategory | null = activeTab === 'quick' ? null : activeTab;
  const activeCategoryCount = activeCategoryTab ? categoryCounts[activeCategoryTab] : 0;
  const selectedCount = onSelectTab ? activePresetCount : activeCategoryCount;

  return (
    <>
      {onSelectTab && <div className="otv-dock-preset-tabs">
        {MATERIAL_CATEGORY_TABS.map((tab) => {
          const tabCount = categoryCounts[tab.id];
          return (
            <Button
              key={tab.id}
              type="button"
              variant="plain"
              className={cn('otv-chip otv-dock-popover-preset-chip', activeTab === tab.id && 'active')}
              data-testid={`dock-preset-tab-${tab.id}`}
              aria-pressed={activeTab === tab.id}
              data-has-selection={tabCount > 0 ? 'true' : 'false'}
              onClick={() => onSelectTab(tab.id)}
            >
              <span>{pickLocalizedText(locale, tab.label, tab.labelEn)}</span>
              {tabCount > 0 && (
                <span className="otv-dock-preset-tab-count" data-testid={`dock-preset-count-${tab.id}`}>
                  {tabCount}
                </span>
              )}
            </Button>
          );
        })}
        <Button
          type="button"
          variant="plain"
          className={cn('otv-chip otv-dock-popover-preset-chip', activeTab === 'quick' && 'active')}
          data-testid="dock-preset-tab-quick"
          aria-pressed={activeTab === 'quick'}
          data-has-selection={matchedQuickPromptId ? 'true' : 'false'}
          onClick={() => onSelectTab('quick')}
        >
          <span>{translations.workspace.quickPromptsTab}</span>
          {matchedQuickPromptId && (
            <span
              className="otv-dock-preset-tab-dot"
              data-testid="dock-preset-dot-quick"
              aria-hidden="true"
            />
          )}
        </Button>
      </div>}

      <div className="otv-dock-popover-scroll">
        {activeTab === 'quick' ? (
          QUICK_PROMPT_TEMPLATES.length > 0 ? (
            QUICK_PROMPT_TEMPLATES.map((tpl) => {
              const selected = matchedQuickPromptId === tpl.id;
              return (
                <Button
                  key={tpl.id}
                  type="button"
                  variant="plain"
                  className={cn('otv-mention-item', selected && 'active')}
                  aria-pressed={selected}
                  onClick={() => onSelectQuickPrompt(tpl.prompt)}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-2)', minWidth: 0 }}>
                    <span style={{ fontWeight: 600 }}>{tpl.label}</span>
                    <span className="otv-subtle" style={{ fontSize: 'var(--od-text-xs)' }}>
                      {tpl.prompt.slice(0, 56)}…
                    </span>
                  </div>
                  {selected && <RiCheckLine size={13} aria-hidden="true" style={{ flexShrink: 0 }} />}
                </Button>
              );
            })
          ) : (
            <div className="otv-dock-popover-empty">{translations.workspace.emptyQuickPrompts}</div>
          )
        ) : (
          (() => {
            const tabPresets = allPresets.filter((p) => p.category === activeTab);
            if (tabPresets.length === 0) {
              return <div className="otv-dock-popover-empty">{translations.workspace.emptyCategoryPresets}</div>;
            }
            return tabPresets.map((preset) => {
              const selected = isPresetSelected(preset);
              return (
                <Button
                  key={preset.id}
                  type="button"
                  variant="plain"
                  className={cn('otv-mention-item', selected && 'active')}
                  aria-pressed={selected}
                  onClick={() => onSelectPreset(preset)}
                >
                  <div className="otv-dock-preset-item-body">
                    <MaterialVisualPreview preset={preset} category={preset.category} size="sm" />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-2)', minWidth: 0 }}>
                      <span style={{ fontWeight: 600 }}>
                        {pickLocalizedText(locale, preset.name, preset.nameEn)}
                      </span>
                      <span className="otv-subtle" style={{ fontSize: 'var(--od-text-xs)' }}>
                        {preset.description}
                      </span>
                    </div>
                  </div>
                  {selected && <RiCheckLine size={13} aria-hidden="true" style={{ flexShrink: 0 }} />}
                </Button>
              );
            });
          })()
        )}
      </div>

      {selectedCount > 0 && (
        <div className="otv-dock-presets-footer" data-testid="dock-presets-footer">
          <span data-testid="dock-presets-selected-summary">
            {selectedCount === 1
              ? translations.workspace.presetsSelectedSingle
              : translations.workspace.presetsSelectedPlural.replace('{count}', String(selectedCount))}
          </span>
          <div className="otv-dock-presets-footer-actions">
            {activeCategoryTab && activeCategoryCount > 0 && (!onSelectTab || activeCategoryCount < activePresetCount) && (
              <Button
                type="button"
                variant="plain"
                className="otv-dock-presets-clear-btn"
                data-testid="dock-presets-clear-tab-btn"
                onClick={() => onClearPresets(activeCategoryTab)}
              >
                {translations.workspace.clearPresetCategory}
              </Button>
            )}
            {onSelectTab && (
              <Button
                type="button"
                variant="plain"
                className="otv-dock-presets-clear-btn"
                data-testid="dock-presets-clear-all-btn"
                onClick={() => onClearPresets()}
              >
                {translations.workspace.clearAllPresets}
              </Button>
            )}
          </div>
        </div>
      )}
    </>
  );
};

import React from 'react';
import RiArchiveLine from 'open-design-ui/icons/archive-line';
import RiBookOpenLine from 'open-design-ui/icons/book-open-line';
import RiBuilding2Line from 'open-design-ui/icons/building-2-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiClapperboardLine from 'open-design-ui/icons/clapperboard-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiFocus3Line from 'open-design-ui/icons/focus-3-line';
import RiGlobeLine from 'open-design-ui/icons/globe-line';
import RiGridLine from 'open-design-ui/icons/grid-line';
import RiLayout2Line from 'open-design-ui/icons/layout-2-line';
import RiLayoutGridLine from 'open-design-ui/icons/layout-grid-line';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import RiSunLine from 'open-design-ui/icons/sun-line';
import RiTimeLine from 'open-design-ui/icons/time-line';
import RiUser3Line from 'open-design-ui/icons/user-3-line';
import RiUserLine from 'open-design-ui/icons/user-line';
import { CharacterViewsIcon } from '@/components/common/ToolIcons';
import { Button } from 'open-design-ui/button';
import {
  IMAGE_SCENARIO_PRESETS,
  IMAGE_SCENARIO_SECTIONS,
  type ImageScenarioIconKey,
  type ImageScenarioPreset,
} from '@shared/image-scenarios';

function renderScenarioIcon(icon: ImageScenarioIconKey): React.ReactNode {
  switch (icon) {
    case 'storyboard-blocking':
      return <RiClapperboardLine size={14} aria-hidden="true" />;
    case 'storyboard':
      return <RiBookOpenLine size={14} aria-hidden="true" />;
    case 'grid-25':
      return <RiGridLine size={14} aria-hidden="true" />;
    case 'grid-4':
      return <RiLayout2Line size={14} aria-hidden="true" />;
    case 'clock-3':
    case 'clock-5':
      return <RiTimeLine size={14} aria-hidden="true" />;
    case 'portrait-texture':
      return <RiUser3Line size={14} aria-hidden="true" />;
    case 'cinema-lighting':
      return <RiSunLine size={14} aria-hidden="true" />;
    case 'panorama-720':
      return <RiGlobeLine size={14} aria-hidden="true" />;
    case 'grid-9':
      return <RiLayoutGridLine size={14} aria-hidden="true" />;
    case 'char-3view':
      return <CharacterViewsIcon size={14} />;
    case 'face-3view':
      return <RiFocus3Line size={14} aria-hidden="true" />;
    case 'char-sheet':
      return <RiUserLine size={14} aria-hidden="true" />;
    case 'scene-sheet':
      return <RiBuilding2Line size={14} aria-hidden="true" />;
    case 'product-sheet':
      return <RiArchiveLine size={14} aria-hidden="true" />;
    default:
      return <RiFilmLine size={14} aria-hidden="true" />;
  }
}

interface DockImageScenarioPopoverProps {
  isZh: boolean;
  selectedScenarioId?: string;
  onSelectScenario: (preset: ImageScenarioPreset | null) => void;
}

export const DockImageScenarioPopover: React.FC<DockImageScenarioPopoverProps> = ({
  isZh,
  selectedScenarioId,
  onSelectScenario,
}) => {
  const col1 = IMAGE_SCENARIO_SECTIONS.filter((s) => s.column === 1);
  const col2 = IMAGE_SCENARIO_SECTIONS.filter((s) => s.column === 2);

  const renderSection = (section: (typeof IMAGE_SCENARIO_SECTIONS)[number]) => {
    const items = IMAGE_SCENARIO_PRESETS.filter((p) => p.category === section.category);
    return (
      <div key={section.category} className="otv-scenario-section">
        <div className="otv-scenario-section-title">
          {isZh ? section.labelZh : section.labelEn}
        </div>
        <div className="otv-scenario-list">
          {items.map((item) => {
            const active = selectedScenarioId === item.id;
            return (
              <Button
                key={item.id}
                type="button"
                variant="plain"
                className="otv-scenario-item"
                data-active={active ? 'true' : undefined}
                title={isZh ? item.descriptionZh : item.descriptionEn}
                onClick={() => onSelectScenario(active ? null : item)}
              >
                <span className="otv-scenario-item-icon" data-new={item.isNew ? 'true' : undefined}>
                  {renderScenarioIcon(item.icon)}
                </span>
                <span className="otv-scenario-item-label">
                  {isZh ? item.labelZh : item.labelEn}
                </span>
                {active && <RiCheckLine size={12} className="otv-scenario-item-check" aria-hidden="true" />}
              </Button>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="otv-scenario-popover-body">
      {selectedScenarioId && (
        <div className="otv-scenario-active-bar">
          <span className="otv-scenario-active-hint">
            <RiSparkling2Line size={11} aria-hidden="true" />
            <span>{isZh ? '已启用专业出图模式' : 'Scenario preset active'}</span>
          </span>
          <Button
            type="button"
            variant="plain"
            size="xs"
            className="otv-scenario-clear-btn"
            onClick={() => onSelectScenario(null)}
          >
            <RiCloseLine size={11} aria-hidden="true" />
            <span>{isZh ? '清除' : 'Clear'}</span>
          </Button>
        </div>
      )}
      <div className="otv-scenario-grid">
        <div className="otv-scenario-col">{col1.map(renderSection)}</div>
        <div className="otv-scenario-col">{col2.map(renderSection)}</div>
      </div>
    </div>
  );
};

import { useEffect, useRef } from 'react';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { RiSparklingLine } from 'open-design-ui/icons';
import { ChannelPlatformIcon } from '../ChannelPlatformIcon';
import type {
  PaletteCategoryId,
  PaletteGroup,
  PaletteItem,
  PaletteTriggerKind,
} from './commandPalette';

export type PersonalAgentCommandPaletteProps = {
  trigger: PaletteTriggerKind;
  groups: PaletteGroup[];
  flat: PaletteItem[];
  activeIndex: number;
  onHoverIndex: (index: number) => void;
  onSelect: (item: PaletteItem) => void;
};

function categoryLabelKey(trigger: PaletteTriggerKind, category: PaletteCategoryId): string {
  if (category === 'views') return 'Open views';
  if (category === 'work_agents') return trigger === '/' ? 'Agent actions' : 'Work Agents';
  if (category === 'routines') return trigger === '/' ? 'Routines & memory' : 'Follow-up routines';
  if (category === 'memory') return trigger === '/' ? 'Routines & memory' : 'Saved notes';
  if (category === 'channels') return 'Quick channels';
  return 'Creative studios';
}

export function PersonalAgentCommandPalette({
  trigger,
  groups,
  flat,
  activeIndex,
  onHoverIndex,
  onSelect,
}: PersonalAgentCommandPaletteProps) {
  const { t } = useI18n();
  const rowRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const safeActive = flat.length > 0 ? Math.max(0, Math.min(activeIndex, flat.length - 1)) : -1;
  const activeItem = safeActive >= 0 ? flat[safeActive] : undefined;

  useEffect(() => {
    if (!activeItem) return;
    const el = rowRefs.current.get(activeItem.id);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [activeItem]);

  let runningFlatIdx = 0;

  return (
    <div
      className="om-pa-slash-menu"
      data-trigger={trigger}
      role="listbox"
      aria-label={trigger === '/' ? t('Commands & views') : t('Target sessions, channels & memory')}
    >
      <div className="om-pa-palette-head">
        <span className="om-pa-palette-head-title">
          {trigger === '/' ? t('Commands & views') : t('Target sessions, channels & memory')}
        </span>
        <span className="om-pa-palette-kbd">↑↓ · Enter · Esc</span>
      </div>

      <div className="om-pa-palette-scroll">
        {flat.length === 0 ? (
          <div className="om-pa-palette-empty">
            {trigger === '/' ? t('No matching commands') : t('No matching targets')}
          </div>
        ) : (
          groups.map((group) => (
            <div key={group.category} className="om-pa-palette-group">
              <div className="om-pa-palette-group-label">
                {t(categoryLabelKey(trigger, group.category))}
              </div>
              {group.items.map((item) => {
                const idx = runningFlatIdx;
                runningFlatIdx += 1;
                const isActive = idx === safeActive;
                return (
                  <Button
                    key={item.id}
                    ref={(node: HTMLButtonElement | null) => {
                      if (node) rowRefs.current.set(item.id, node);
                      else rowRefs.current.delete(item.id);
                    }}
                    variant="plain"
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    data-highlighted={isActive ? 'true' : undefined}
                    className="om-pa-slash-row"
                    onMouseEnter={() => onHoverIndex(idx)}
                    onMouseDown={(e) => {
                      // Prevent textarea blur before selection executes.
                      e.preventDefault();
                    }}
                    onClick={() => onSelect(item)}
                  >
                    <span className="om-pa-palette-icon" data-category={item.category}>
                      {item.platform ? (
                        <ChannelPlatformIcon platform={item.platform} size={18} badge />
                      ) : item.icon ? (
                        <RemixIcon name={item.icon} size={14} />
                      ) : (
                        <RiSparklingLine size={14} />
                      )}
                      {item.statusDot && (
                        <span
                          className="om-pa-palette-status-dot om-pa-state-dot"
                          data-state={item.statusDot}
                          aria-hidden="true"
                        />
                      )}
                    </span>
                    <span className="om-pa-palette-copy">
                      <span className="om-pa-palette-top-row">
                        <span className="om-pa-slash-cmd">{item.token}</span>
                        {item.title && item.title !== item.token && (
                          <span className="om-pa-palette-title">{item.title}</span>
                        )}
                        {item.badge && (
                          <span className="om-pa-palette-badge" data-badge={item.badge}>
                            {t(item.badge)}
                          </span>
                        )}
                      </span>
                      <span className="om-pa-slash-desc">
                        <span>{item.description}</span>
                        {item.usageHint && (
                          <span className="om-pa-palette-hint">{item.usageHint}</span>
                        )}
                      </span>
                    </span>
                  </Button>
                );
              })}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

import type { ScenarioBriefField } from '../../../../shared/scenarios';
import { Select } from '../../components/ui';
import { FilterChip } from '../../components/ui/FilterChip';
import { SocialPlatformGlyph } from './SocialPlatformGlyph';

export function BriefChoiceField({
  field,
  stringVal,
  arrayVal,
  t,
  onUpdate,
  showPlatformGlyphs = false,
}: {
  field: ScenarioBriefField;
  stringVal: string;
  arrayVal: string[];
  t: (key: string) => string;
  onUpdate: (fieldId: string, value: string | string[]) => void;
  showPlatformGlyphs?: boolean;
}) {
  if (!field.options) return null;
  if (field.kind === 'select') {
    return (
      <Select
        label={t(field.label)}
        value={stringVal || field.options[0]?.id || ''}
        options={field.options.map(opt => ({ value: opt.id, label: t(opt.label) }))}
        onCommit={next => onUpdate(field.id, next)}
      />
    );
  }
  if (field.kind === 'multi') {
    const isPlatformFocus = showPlatformGlyphs && field.id === 'platformFocus';
    return (
      <div className="om-step-chip-list" role="group" aria-label={t(field.label)}>
        {field.options.map(opt => {
          const selected = arrayVal.includes(opt.id);
          return (
            <FilterChip
              key={opt.id}
              active={selected}
              className={isPlatformFocus ? 'om-step-platform-chip' : undefined}
              onClick={() => {
                const next = selected ? arrayVal.filter(id => id !== opt.id) : [...arrayVal, opt.id];
                onUpdate(field.id, next);
              }}
            >
              {isPlatformFocus && <SocialPlatformGlyph platform={opt.id} size="sm" />}
              <span>{t(opt.label)}</span>
            </FilterChip>
          );
        })}
      </div>
    );
  }
  return null;
}

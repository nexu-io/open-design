import { useId, useMemo, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { RiAddLine, RiArrowDownSLine, RiArrowUpSLine, RiSubtractLine } from 'open-design-ui/icons';
import { isCssPropertyValueAccepted } from '../../edit-mode/cloud-visual-engine';
import { CloudFieldInput, CloudToolbarButton } from './CloudToolbarButton';
import type { CloudVisualEditStrings } from './visual-edit-copy';
import styles from './CloudEditor.module.css';

const sides = ['top', 'right', 'bottom', 'left'] as const;
type SpacingProperty = 'margin' | 'padding';
type Side = typeof sides[number];

// Use the browser's shorthand parser so spaces inside calc() stay in the same field.
// Keep unresolved variables and CSS-wide keywords in the original shorthand input.
function readSides(property: SpacingProperty, value: string) {
  if (typeof document === 'undefined') return null;
  const { style } = document.createElement('div');
  style[property] = value || '0px';
  const parts = sides.map(side => style.getPropertyValue(`${property}-${side}`));
  return parts.every(Boolean) && isCssPropertyValueAccepted(property, parts.join(' ')) ? parts : null;
}

function isMixed(parts: string[] | null) {
  return parts?.some(part => part !== parts[0]) ?? false;
}

const dimension = /^([+-]?(?:\d*\.)?\d+)([a-z]+|%)?$/i;

export function VisualSpacingField({ property, value, copy, disabled, onChange }: {
  property: SpacingProperty;
  value: string;
  copy: CloudVisualEditStrings;
  disabled: boolean;
  onChange: (next: string, side?: Side) => void;
}) {
  const id = useId();
  const label = copy[property];
  const parts = useMemo(() => readSides(property, value), [property, value]);
  const [expanded, setExpanded] = useState(parts !== null);
  const [draft, setDraft] = useState<{ side?: Side; text: string } | null>(null);
  const Chevron = expanded ? RiArrowUpSLine : RiArrowDownSLine;

  function apply(raw: string, side?: Side) {
    let next = raw.trim();
    if (next && dimension.test(next) && Number.isFinite(Number(next))) next += 'px';
    if (side) {
      if (!parts || !next) return;
      next = parts.map((part, i) => sides[i] === side ? next : part).join(' ');
    }
    if (isCssPropertyValueAccepted(property, next)) onChange(next, side);
  }

  return (
    <div className={styles.visualFull} data-spacing-layout={expanded && parts ? 'sides' : 'single'}>
      {parts ? (
        <Button type="button" variant="plain" className={`om-disclosure-row-label ${styles.spacingToggle}`}
          aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>
          {label}<Chevron size={14} aria-hidden="true" />
        </Button>
      ) : <label htmlFor={id}>{label}</label>}

      {expanded && parts ? (
        <div id={id} className={styles.spacingSides} role="group" aria-label={label}>
          {sides.map((side, index) => {
            const name = `${label} ${copy.sides[side]}`;
            const current = parts[index]!;
            const shown = draft?.side === side ? draft.text : current;
            const numeric = dimension.exec(current);
            const canDecrease = property === 'margin' || Number(numeric?.[1]) > 0;
            function step(delta: number) {
              if (!numeric) return;
              const n = Number((Number(numeric[1]) + delta).toFixed(6));
              setDraft(null);
              apply(`${property === 'padding' ? Math.max(0, n) : n}${numeric[2] || 'px'}`, side);
            }
            return (
              <div key={side} className={styles.spacingCell} data-form-field="intrinsic">
                <label htmlFor={`${id}-${side}`}>{copy.sides[side]}</label>
                {numeric && <CloudToolbarButton label={`${copy.decrease} ${name}`} icon={<RiSubtractLine />}
                  disabled={disabled || !canDecrease} onClick={() => step(-1)} />}
                <CloudFieldInput id={`${id}-${side}`} aria-label={name} type="text" disabled={disabled}
                  appearance="embedded" style={{ width: numeric ? `${Math.max(4, shown.length)}ch` : '100%' }}
                  value={shown}
                  onChange={e => {
                    setDraft({ side, text: e.target.value });
                    apply(e.target.value, side);
                  }}
                  onBlur={() => setDraft(null)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (numeric && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                      e.preventDefault();
                      step(e.key === 'ArrowUp' ? 1 : -1);
                    }
                  }}
                />
                {numeric && <CloudToolbarButton label={`${copy.increase} ${name}`} icon={<RiAddLine />}
                  disabled={disabled} onClick={() => step(1)} />}
              </div>
            );
          })}
        </div>
      ) : (
        <CloudFieldInput id={id} type="text" aria-label={label} disabled={disabled} placeholder="0px"
          value={draft?.text ?? value}
          onChange={e => {
            setDraft({ text: e.target.value });
            apply(e.target.value);
          }}
          onBlur={() => {
            if (draft && isMixed(parts)) setExpanded(true);
            setDraft(null);
          }}
        />
      )}
    </div>
  );
}

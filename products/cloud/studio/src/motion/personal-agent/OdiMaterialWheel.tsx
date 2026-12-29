import { useState, type CSSProperties, type KeyboardEvent, type RefObject } from 'react';
import { IconButton } from 'open-design-ui/icon-button';
import type { OdiMaterial } from '../../../../packages/design-system/brand/odi-knit/materials';
import { OdiAvatar, type OdiState } from '../../../../packages/design-system/react/OdiAvatar';
import { useI18n } from '../../i18n/I18n';
import { useOdiMaterial } from './OdiMaterial';

type Props = {
  expression: OdiState;
  target: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
};

export function OdiMaterialWheel({ expression, target, onClose }: Props) {
  const { t } = useI18n();
  const { material, select } = useOdiMaterial();
  const [preview, setPreview] = useState<OdiMaterial>();
  const options = [
    ['gummy', t('Gummy')],
    ['frosted', t('Frosted glass')],
    ['knit', t('Knit')],
    ['foil', t('Silver foil')],
    ['original', t('Green knit')],
    ['liquid', t('Liquid silver')],
    ['fur', t('Plush')],
  ] as const;

  function choose(next: OdiMaterial) {
    select(next);
    onClose();
  }

  function move(event: KeyboardEvent<HTMLButtonElement>, i: number) {
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const buttons = event.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>('.om-pa-material-choice');
    buttons[(i + step + buttons.length) % buttons.length].focus();
  }

  return (
    <div className="om-pa-material-wheel">
      {options.map(([value, label], i) => (
        <IconButton
          key={value}
          type="button"
          variant="plain"
          className="om-pa-material-choice"
          style={{ '--angle': `${-90 + (i - .5) * 360 / options.length}deg` } as CSSProperties}
          aria-label={label}
          aria-pressed={value === material}
          onPointerEnter={event => { if (event.pointerType === 'mouse') setPreview(value); }}
          onPointerLeave={() => setPreview(undefined)}
          onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setPreview(value); }}
          onBlur={() => setPreview(undefined)}
          onKeyDown={event => move(event, i)}
          onClick={() => choose(value)}
          icon={<OdiAvatar material={value} state="typing" paused />}
        />
      ))}
      <IconButton
        type="button"
        variant="plain"
        className="om-pa-material-current"
        aria-label={t('Close')}
        onClick={onClose}
        icon={
          <OdiAvatar
            material={preview ?? material}
            state={expression}
            target={expression === 'idle' ? target : undefined}
            paused={expression === 'idle'}
          />
        }
      />
    </div>
  );
}

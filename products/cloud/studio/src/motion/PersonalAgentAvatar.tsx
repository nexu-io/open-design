import { useEffect, useRef, useState } from 'react';
import { IconButton } from 'open-design-ui/icon-button';
import { OdiAvatar, odiClipDuration, type OdiState } from '../../../packages/design-system/react/OdiAvatar';
import { Popover } from '../components/ui/Popover';
import { useI18n } from '../i18n/I18n';
import { useOdiMaterial } from './personal-agent/OdiMaterial';
import { OdiMaterialWheel } from './personal-agent/OdiMaterialWheel';
import './personalAgentAvatar.css';

export type AgentExpression = Exclude<OdiState, 'greeting'>;

type Props = { expression: AgentExpression } & (
  | { decorative: true; greeting?: never }
  | { decorative?: false; name: string; greeting?: boolean }
);

export function PersonalAgentAvatar(props: Props) {
  const { t } = useI18n();
  const { material } = useOdiMaterial();
  const { expression } = props;
  const canWave = !!props.greeting && material === 'original' && expression === 'idle';
  const [wavePending, setWavePending] = useState(canWave);
  const greeting = wavePending && canWave;
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  // A live expression can interrupt the first wave. Returning to idle never replays it.
  useEffect(() => {
    if (!wavePending) return;
    if (!canWave) {
      setWavePending(false);
      return;
    }
    const timer = window.setTimeout(() => setWavePending(false), odiClipDuration('greeting'));
    return () => window.clearTimeout(timer);
  }, [canWave, wavePending]);

  const portrait = (
    <span className="om-pa-sprig" aria-hidden="true">
      <OdiAvatar
        className={greeting ? 'om-pa-greeting' : 'om-pa-expression'}
        material={material}
        state={greeting ? 'greeting' : expression}
        paused={open && !greeting}
        target={props.decorative || greeting ? undefined : button}
      />
    </span>
  );

  if (props.decorative) {
    return <span className="om-pa-drawer-orb" data-expression={expression} aria-hidden="true">{portrait}</span>;
  }

  const label = t('Choose a material for {name}', { name: props.name });
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      aria-label={label}
      initialFocus={type => type === 'keyboard'}
      sideOffset={({ anchor, positioner }) =>
        props.greeting ? -(anchor.height + positioner.height) / 2 : -anchor.height}
      collisionAvoidance={{ side: 'shift', align: 'shift' }}
      renderPanel={<div data-centered={props.greeting || undefined} />}
      className="om-pa-material-popup"
      trigger={
        <IconButton
          ref={button}
          type="button"
          variant="plain"
          className="om-pa-dot-orb"
          aria-label={label}
          data-expression={expression}
          icon={portrait}
        />
      }
    >
      <OdiMaterialWheel expression={expression} target={button} onClose={() => setOpen(false)} />
    </Popover>
  );
}

export function OdiMiniIcon({
  size = 18,
  paused = false,
  mood,
}: {
  size?: number;
  paused?: boolean;
  mood?: 'idle' | 'working' | 'waiting' | 'paused';
}) {
  const { material } = useOdiMaterial();
  const effectiveMood = mood ?? (paused ? 'paused' : 'idle');
  const sleeping = effectiveMood === 'paused';
  return (
    <span className="om-pa-mini-icon" data-paused={sleeping || undefined} data-mood={effectiveMood} aria-hidden="true">
      <OdiAvatar
        material={material}
        state={sleeping ? 'resting' : effectiveMood}
        size={size}
        paused={paused || sleeping || effectiveMood === 'idle'}
      />
    </span>
  );
}

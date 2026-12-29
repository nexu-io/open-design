import { Button } from 'open-design-ui/button';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { RiZoomInLine, RiZoomOutLine } from 'open-design-ui/icons';

export function DesignZoomControls({
  zoom,
  steps,
  className,
  onChange,
}: {
  zoom: number;
  steps: readonly number[];
  className?: string;
  onChange: (updater: (current: number) => number) => void;
}) {
  const { t } = useI18n();
  return (
    <div className={className ? `om-design-header-group ${className}` : 'om-design-header-group'} style={{ gap: 2 }}>
      <Tooltip label={t('Zoom out')}>
        <Button variant="ghost" size="xs"
          aria-label={t('Zoom out')}
          icon={<RiZoomOutLine size={14} />}
          onClick={() => onChange(z => steps[Math.max(0, steps.indexOf(z) - 1)] ?? 75)}
        />
      </Tooltip>
      <Tooltip label={t('Zoom')}>
        <Button type="button" size="xs" variant="ghost" onClick={() => onChange(() => 100)}>{zoom}%</Button>
      </Tooltip>
      <Tooltip label={t('Zoom in')}>
        <Button variant="ghost" size="xs"
          aria-label={t('Zoom in')}
          icon={<RiZoomInLine size={14} />}
          onClick={() => onChange(z => steps[Math.min(steps.length - 1, steps.indexOf(z) + 1)] ?? 125)}
        />
      </Tooltip>
    </div>
  );
}

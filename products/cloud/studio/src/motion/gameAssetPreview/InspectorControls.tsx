import { Button } from 'open-design-ui/button';
import { RemixIcon } from '../../icons/RemixIcons';

export function InspectorAction({ label, icon, onClick, disabled }: {
  label: string; icon: string; onClick: () => void; disabled?: boolean;
}) {
  return <Button variant="ghost" size="xs" type="button" aria-label={label} title={label} icon={<RemixIcon name={icon} size={16} />}
    onClick={onClick} disabled={disabled} />;
}

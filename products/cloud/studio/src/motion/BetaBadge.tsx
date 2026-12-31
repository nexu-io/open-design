import { NavBadge } from '../components/ui/NavBadge';

/** Product-wide beta marker shown beside the logo. Static label: no tooltip, no click action. */
export function BetaBadge() {
  return <NavBadge label="Beta" size="xs" className="om-beta-badge" />;
}

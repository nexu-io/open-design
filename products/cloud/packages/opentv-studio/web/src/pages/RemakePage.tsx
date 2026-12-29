import { useLocation } from 'react-router';
import { isStudioEmbed } from '../utils/studioEmbed';
import { RemakeView } from '../components/remake/RemakeView';

export function RemakePage() {
  // AdaptStudio reads its session once at mount. Restore a different history entry on the same path.
  const { key } = useLocation();
  return <RemakeView key={isStudioEmbed() ? key : undefined} />;
}

export default RemakePage;

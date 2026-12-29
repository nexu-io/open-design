import { useEffect } from 'react';
import { useParams } from 'react-router';
import { useAppStore } from '../store/useAppStore';
import { lazyWithRetry } from '../utils/lazyWithRetry';

const SettingsCenter = lazyWithRetry(
  () =>
    import('../components/settings/SettingsCenter').then((m) => ({
      default: m.SettingsCenter,
    })),
  { name: 'SettingsCenter' },
);

export function SettingsPage() {
  const { section } = useParams<{ section?: string }>();
  const syncSettingsRoute = useAppStore((s) => s.syncSettingsRoute);

  useEffect(() => {
    syncSettingsRoute(section);
  }, [section, syncSettingsRoute]);

  return <SettingsCenter />;
}

export default SettingsPage;

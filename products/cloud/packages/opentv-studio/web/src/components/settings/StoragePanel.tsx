import { Button } from 'open-design-ui/button';
import { useEffect, useState } from 'react';
import { formatStorage, getStorageText, type StorageCommand, type StorageGroup, type StorageRow } from '@shared/storage';
import { getHost, storage } from '../../host';
import { useAppStore } from '../../store/useAppStore';

export function StoragePanel() {
  const host = getHost();
  const locale = useAppStore(state => state.locale);
  const t = getStorageText(locale);
  const [rows, setRows] = useState<StorageRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<'failure' | 'openUpdateFailure' | 'updateFailure'>();

  async function manage(command: StorageCommand, group?: StorageGroup) {
    setBusy(true);
    setFailure(undefined);
    const message = group !== 'updates' ? 'failure'
      : command === 'reveal' ? 'openUpdateFailure' : 'updateFailure';
    try {
      const result = await host.invoke<StorageRow[]>(storage, 'manage', { command, group });
      if (!result.ok) setFailure(message);
      else if (command !== 'reveal') setRows(result.data);
    } catch {
      setFailure(message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (host.available(storage)) void manage('scan');
  }, [host]);

  if (!host.available(storage)) return null;
  return (
    <section className="otv-sc-card" data-testid="storage-panel" aria-busy={busy}>
      <div className="otv-sc-card-head">
        <h2 className="otv-sc-card-title">{t.title}</h2>
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => void manage('scan')}>{t.refresh}</Button>
      </div>
      <div className="otv-sc-row">
        <div className="otv-sc-row-desc" role="status">{failure ? t[failure] : busy ? t.scanning : t.hint}</div>
      </div>
      {rows.map(({ group, available, bytes, reclaimable, partial }) => (
        <div className="otv-sc-row" key={group}>
          <div className="otv-sc-row-info">
            <div className="otv-sc-row-label">{t[group]}</div>
            <div className="otv-sc-row-desc">
              {formatStorage(bytes, locale, partial)}{partial && ` · ${t.partial}`}
            </div>
          </div>
          <Button variant="secondary" size="sm" disabled={busy || !available} onClick={() => void manage('reveal', group)}>
            {t.open}
          </Button>
          {group !== 'projects' && reclaimable > 0 && (
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => void manage('clean', group)}>
              {group === 'models' ? t.remove : group === 'updates' ? t.clearUpdates : t.clean} · {formatStorage(reclaimable, locale)}
            </Button>
          )}
        </div>
      ))}
    </section>
  );
}

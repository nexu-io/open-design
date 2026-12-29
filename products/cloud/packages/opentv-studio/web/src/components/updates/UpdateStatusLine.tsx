import { useEffect, useState } from 'react';
import { parseUpdateStatus, type UpdateStatus } from '../../../../../../packages/opentv-shared/update-status';
import { appUpdates, getHost } from '../../host';
import { updateStatusFor } from '../../i18n/updateStatus';
import { useAppStore } from '../../store/useAppStore';

export function UpdateStatusLine() {
  const host = getHost();
  const [status, setStatus] = useState<UpdateStatus>(null);
  const locale = useAppStore(s => s.locale);
  const text = updateStatusFor(locale);
  useEffect(() => host.subscribe(appUpdates, 'status', value => setStatus(parseUpdateStatus(value))), [host]);
  if (!status) return null;
  return (
    <div role="status" className="otv-sc-page-desc">
      {'failure' in status ? text[status.failure] : <>
        {text.download} {status.percent}% <progress max={100} value={status.percent} aria-label={text.download} />
      </>}
    </div>
  );
}

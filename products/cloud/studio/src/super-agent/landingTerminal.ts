import { apiUrl } from '../../../shared/api-paths';
import { landingFlowId, landingRollout, operationPattern, outcomes, terminalPath, type AutoSend, type ReasonCode } from '../../../shared/landing-flow';
import { getGameFetch } from '../gameHostBoundary/api';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';

// Keep only recent consumed IDs across tabs, never the prompt, owner or operation details.
function consumedInTab(id: string, remember = false) {
  const key = 'om:studio:landing-consumed:v1';
  try {
    const storage = safeLocalStorage();
    const recent = JSON.parse(storage?.getItem(key) ?? '[]');
    if (!Array.isArray(recent)) return false;
    if (remember) storage?.setItem(key, JSON.stringify([...recent.slice(-31), id]));
    return recent.includes(id);
  } catch {
    // fail-open: without cross-tab storage, a missing record is still reportable.
    return false;
  }
}

export function landingTerminal(id: string) {
  let rollout: ReturnType<typeof landingRollout>;
  let inspected = false;
  let settled = false;
  let waiting = false;
  const observe = (raw: unknown) => {
    inspected = true;
    rollout = landingRollout(raw);
  };
  function report(code: ReasonCode, auto: AutoSend = 'skipped') {
    if (settled || (inspected && !rollout) || (!rollout && code !== 'not_found' && code !== 'read_failed')) return;
    settled = true;
    // A draft that disappeared after the peek can already belong to the winning tab.
    if (code === 'not_found' && (inspected || consumedInTab(id))) return;
    // Keep the draft key local. Missing records have no operation reference, so
    // retain an independent delivery key across reloads of the same tab.
    const key = 'om:studio:landing-terminal:' + id;
    const storage = safeSessionStorage();
    let delivery: string | undefined = globalThis.crypto?.randomUUID?.();
    try {
      const existing = storage?.getItem(key);
      if (existing === 'done') return;
      if (existing && operationPattern.test(existing)) delivery = existing;
      else if (delivery) storage?.setItem(key, delivery);
    } catch {
      // fail-open: Redis still deduplicates known operations without tab storage.
    }
    if (!rollout && !delivery) return;
    const body = JSON.stringify({ flow_id: landingFlowId, operation_ref: rollout?.operationRef ?? null,
      variant: rollout?.variant ?? null, reason: rollout?.reason ?? null, revision: rollout?.revision ?? null,
      result: outcomes[code], reason_code: code, auto_send: auto });
    const send = async () => getGameFetch()?.(apiUrl(terminalPath), {
      method: 'POST', keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json', ...(!rollout && delivery && { 'X-Flow-Delivery': delivery }) }, body,
    });
    void (async () => {
      // fail-open: retry once with the same delivery key on transport failure.
      let response = await send().catch(() => null);
      if (!response || response.status >= 500) response = await send();
      if (response?.status === 204) storage?.setItem(key, 'done');
    })().catch(() => console.warn('Landing outcome delivery could not be confirmed.'));
  }
  function sending() {
    const close = () => finish('unknown');
    const timer = window.setTimeout(close, 30_000);
    window.addEventListener('pagehide', close, { once: true });
    function finish(status: AutoSend) {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', close);
      report('ok', status);
    }
    return finish;
  }
  return { observe, report, sending, consumed: () => consumedInTab(id, true),
    get alreadyConsumed() { return consumedInTab(id); },
    get settled() { return settled; },
    expectEditor() { waiting = true; },
    edited(saved: boolean) { if (waiting) report(saved ? 'ok' : 'save_failed'); },
  };
}

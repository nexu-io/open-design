import { bindEntryRecovery } from './utils/entryRecovery';
import { observeStartupVisibility } from './utils/initialPageLoad';
import { RUNTIME_CONFIG_GLOBAL_KEY } from '../../packages/observability/config';
import { mountOpenDesignLoading } from '../../packages/design-system/loading';

bindEntryRecovery();
observeStartupVisibility(document);

// The head is complete here, before the main module and its imports evaluate.
for (const key of ['__OM_IP_COUNTRY__', '__OM_SOURCE_PRODUCT__', RUNTIME_CONFIG_GLOBAL_KEY]) {
  const data = document.head.querySelector(`script[type="application/json"][id="${key}"]`);
  if (!data?.textContent) continue;
  try {
    const value: unknown = JSON.parse(data.textContent);
    if (key === RUNTIME_CONFIG_GLOBAL_KEY
      ? value && typeof value === 'object' && !Array.isArray(value)
      : typeof value === 'string') {
      Object.assign(window, { [key]: Object.freeze(value) });
    }
  } catch {
    // fail-open: An invalid optional hint must not interrupt startup.
  }
}

// Mount the OpenDesign pixel-scan startup animation immediately on the pre-JS
// shell mark while the main Studio bundle is still downloading, and dispose it
// as soon as React replaces #root.
const root = document.getElementById('root');
const mark = root?.querySelector<HTMLElement>('.motion-loading > .motion-loading-mark');

if (root && mark) {
  const dispose = mountOpenDesignLoading(mark);
  const observer = new MutationObserver(() => {
    if (!mark.isConnected) {
      observer.disconnect();
      dispose();
    }
  });
  observer.observe(root, { childList: true, subtree: true });
}

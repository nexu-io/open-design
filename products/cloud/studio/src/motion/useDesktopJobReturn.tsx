import { flushSync } from 'react-dom';
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { GenerationJob } from '../../../shared/gateway';
import type { useAssetBrowser } from './AssetBrowser';
import { useI18n } from '../i18n/I18n';
import { mergeAssetJobs } from './assetTasks';
import { useMediaJobReporter } from './mediaJobReporter';

export function generationOutputsChanged(previous: GenerationJob[], next: GenerationJob[]) {
  const outputs = (items: GenerationJob[]) => JSON.stringify(items.flatMap(job => job.libraryAssets ?? []));
  return outputs(previous) !== outputs(next);
}

export function generationBrowser(browser: ReturnType<typeof useAssetBrowser>, expanded?: GenerationJob) {
  const output = expanded?.libraryAssets?.[0];
  if (!output || !browser.data) return browser;
  const assets = browser.data.assets.filter(asset => asset.id !== output.assetId || asset.currentVersionId !== output.versionId);
  return { ...browser, data: { ...browser.data, assets } };
}

export function useDesktopJobReturn(
  active: boolean, knownJobs: RefObject<GenerationJob[]>, applyJobs: (jobs: GenerationJob[]) => void,
  selectedId: string | undefined, onInfo: (message: string) => void,
) {
  const { t } = useI18n();
  const unavailable = useRef(() => {});
  unavailable.current = () => onInfo(t('Task status unavailable'));
  const lookup = useRef<AbortController | undefined>(undefined);
  const [jobTargets, setJobTargets] = useState<{ id: string; jobId: string }[]>([]);
  const [returned, setReturned] = useState<string>();
  const returnedCard = useRef<HTMLDivElement>(null);
  const desktopUpdates = useMemo(() => ({
    targets: setJobTargets,
    unavailable: () => unavailable.current(),
    removed: (id: string) => applyJobs(knownJobs.current.filter(job => job.id !== id)),
    snapshot: (job: GenerationJob) => applyJobs(mergeAssetJobs(knownJobs.current, [job])),
  }), [knownJobs, applyJobs]);
  const mediaReporter = useMediaJobReporter(active, knownJobs, desktopUpdates);
  useLayoutEffect(() => () => lookup.current?.abort(), [mediaReporter]);
  const returnedJob = returned && returned === selectedId && jobTargets.some(item => item.id === returned)
    ? knownJobs.current.find(job => job.id === returned) : undefined;
  const composing = useRef(false);
  const listening = jobTargets.length > 0;
  useLayoutEffect(() => {
    if (!listening) return;
    const update = (e: Event) => { composing.current = e.type === 'compositionstart'; };
    const controller = new AbortController();
    const options = { signal: controller.signal, capture: true };
    document.addEventListener('compositionstart', update, options);
    document.addEventListener('compositionend', update, options);
    return () => { composing.current = false; controller.abort(); };
  }, [listening]);

  const dismissReturn = useCallback(() => {
    lookup.current?.abort();
    setReturned(undefined);
  }, []);

  function targets(select: (id: string) => void) {
    return mediaReporter?.connected && jobTargets.map(({ id, jobId }) => (
      <span key={jobId} hidden data-od-job-id={jobId} ref={node => {
        if (!node) return;
        function reveal(event: Event) {
          if (event.target !== node || !node?.isConnected || node.dataset.odJobId !== jobId || !mediaReporter?.connected) return;
          const focused = document.activeElement;
          const preserve = composing.current || focused?.matches('input, textarea, [role="textbox"], [contenteditable="true"]')
            || (focused instanceof HTMLElement && focused.isContentEditable)
            || document.querySelector('dialog[open], :is([role="dialog"], [role="alertdialog"], [aria-modal="true"]):not([hidden], [aria-hidden="true"])');
          flushSync(() => { select(id); setReturned(id); });
          const card = returnedCard.current;
          if (card && !preserve && document.activeElement === focused) {
            card.scrollIntoView({ block: 'nearest' });
            card.focus({ preventScroll: true });
          }
          const request = new AbortController();
          lookup.current = request;
          void mediaReporter.resolveTarget(id, request.signal)?.then(found => {
            if (!found && !request.signal.aborted) setReturned(undefined);
          });
        }
        node.addEventListener('od-desktop-job-return', reveal);
        return () => node.removeEventListener('od-desktop-job-return', reveal);
      }} />
    ));
  }

  return { mediaReporter, returnedJob, returnedCard, targets, dismissReturn };
}

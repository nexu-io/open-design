import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import {
  mergeAttributedPlacementHref,
  resolvePlacementSpm,
  sanitizePlacementHtml,
  type OverrideLink,
  type PlacementTracking,
} from './globalPlacementsClient';
import { captureTracertEvent } from './tracertClient';

export interface PlacementShadowLinkActivation {
  element: string;
  href: string;
  linkKey: string | null;
  spmC: string;
  spmD: string;
  fullSpm: string;
}

function createEventId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // ignore
  }
  return `evt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function PlacementShadowHtml({
  html,
  links,
  tracking,
  fallbackAttributedUrl,
  countdownText,
  extraCss,
  themeCss,
  className,
  style,
  onLinkClick,
  onClose,
}: {
  html: string;
  links?: Record<string, OverrideLink>;
  tracking?: PlacementTracking;
  fallbackAttributedUrl?: string;
  countdownText?: string;
  extraCss?: string;
  themeCss?: string;
  className?: string;
  style?: CSSProperties;
  onLinkClick?: (info: PlacementShadowLinkActivation, event: MouseEvent) => void;
  onClose?: (event: MouseEvent) => void;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const onLinkClickRef = useRef(onLinkClick);
  onLinkClickRef.current = onLinkClick;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const countdownTextRef = useRef(countdownText);
  countdownTextRef.current = countdownText;
  const linksKey = JSON.stringify(links ?? null);
  const trackingKey = JSON.stringify(tracking ?? null);
  const stableLinks = useMemo(
    () => JSON.parse(linksKey) as Record<string, OverrideLink> | null,
    [linksKey],
  );
  const stableTracking = useMemo(
    () => JSON.parse(trackingKey) as PlacementTracking | null,
    [trackingKey],
  );

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const currentLinks = stableLinks ?? undefined;
    const currentTracking = stableTracking ?? undefined;
    // Prevent document-level Tracert autoClick from firing a duplicate click on the retargeted Shadow host
    host.setAttribute('data-tracert-ignore', '');
    const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    const baseCss =
      ':host{display:block;all:initial;color:inherit;font:inherit;line-height:inherit;text-align:inherit;white-space:inherit;box-sizing:border-box;}' +
      '*,*::before,*::after{box-sizing:border-box;}';
    shadow.innerHTML = `<style>${baseCss}${extraCss ?? ''}${themeCss ?? ''}</style>${sanitizePlacementHtml(html)}`;

    if (countdownTextRef.current !== undefined) {
      shadow.querySelectorAll('[data-placement-countdown]').forEach((el) => {
        el.textContent = countdownTextRef.current ?? '';
      });
    }

    const cleanups: Array<() => void> = [];
    const anchors = shadow.querySelectorAll('a[data-placement-link], a[href]');
    anchors.forEach((el) => {
      const anchor = el as HTMLAnchorElement;
      const linkKey = anchor.getAttribute('data-placement-link');
      const linkCfg = linkKey && currentLinks ? currentLinks[linkKey] : undefined;
      const rawHref = linkCfg?.href ?? anchor.getAttribute('href') ?? '';
      if (rawHref) {
        const attributed = mergeAttributedPlacementHref(rawHref, {
          defaultQuery: linkCfg?.defaultQuery,
          fallbackAttributedUrl,
        });
        anchor.setAttribute('href', attributed);
      }
      if (linkCfg?.openInNewTab) {
        anchor.setAttribute('target', '_blank');
        anchor.setAttribute('rel', 'noopener noreferrer');
      }
      const spm = resolvePlacementSpm(
        currentTracking,
        linkCfg?.spm ?? anchor.getAttribute('data-tracert-spm') ?? undefined,
      );
      if (spm.fullSpm) anchor.setAttribute('data-tracert-spm', spm.fullSpm);

      const elementName =
        linkCfg?.element ??
        anchor.getAttribute('data-track-element') ??
        currentTracking?.element ??
        linkKey ??
        'cta';

      const handleActivate = (event: MouseEvent) => {
        const currentHref = anchor.getAttribute('href') ?? '';
        void captureTracertEvent(
          'element_click',
          {
            spm: spm.fullSpm || undefined,
            spm_c: spm.spmC || undefined,
            spm_d: spm.spmD || undefined,
            campaign_id: currentTracking?.campaignId,
            placement_id: currentTracking?.placementId,
            element: elementName,
            href: currentHref,
            source: 'shadow_dom',
          },
          { eventId: createEventId(), occurredAt: new Date() },
        );
        onLinkClickRef.current?.(
          { element: elementName, href: currentHref, linkKey, ...spm },
          event,
        );
      };
      const onAux = (event: MouseEvent) => {
        if (event.button === 1) handleActivate(event);
      };
      anchor.addEventListener('click', handleActivate);
      anchor.addEventListener('auxclick', onAux);
      cleanups.push(() => {
        anchor.removeEventListener('click', handleActivate);
        anchor.removeEventListener('auxclick', onAux);
      });
    });

    const closeBtns = shadow.querySelectorAll('[data-placement-close]');
    closeBtns.forEach((btn) => {
      const closeSpm = resolvePlacementSpm(
        currentTracking,
        btn.getAttribute('data-tracert-spm') ?? 'close',
      );
      if (closeSpm.fullSpm) btn.setAttribute('data-tracert-spm', closeSpm.fullSpm);
      const handleClose = (event: Event) => {
        void captureTracertEvent(
          'element_click',
          {
            spm: closeSpm.fullSpm || undefined,
            spm_c: closeSpm.spmC || undefined,
            spm_d: closeSpm.spmD || undefined,
            campaign_id: currentTracking?.campaignId,
            placement_id: currentTracking?.placementId,
            element: 'close',
            source: 'shadow_dom',
          },
          { eventId: createEventId(), occurredAt: new Date() },
        );
        onCloseRef.current?.(event as MouseEvent);
      };
      btn.addEventListener('click', handleClose);
      cleanups.push(() => btn.removeEventListener('click', handleClose));
    });

    return () => {
      cleanups.forEach((fn) => fn());
    };
  }, [html, stableLinks, stableTracking, fallbackAttributedUrl, extraCss, themeCss]);

  useEffect(() => {
    const shadow = hostRef.current?.shadowRoot;
    if (!shadow || countdownText === undefined) return;
    shadow.querySelectorAll('[data-placement-countdown]').forEach((el) => {
      el.textContent = countdownText;
    });
  }, [countdownText]);

  return <div ref={hostRef} className={className} style={style} data-gp-shadow-host="true" />;
}

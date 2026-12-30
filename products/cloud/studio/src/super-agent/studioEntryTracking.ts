import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { sanitizeSnakeEnum } from '../../../tracking/v2/contract';
import { getV2VisitId, isTrackingV2Active, trackV2ElementClicked, trackV2ElementViewed } from '../motion/trackingV2';
import type { ResolvedV2RouteContext } from '../router/V2RouteContext';

export function useStudioCardViews(
  root: RefObject<HTMLElement | null>, route: ResolvedV2RouteContext,
  kind: 'design' | 'motion', active: boolean, listKey = '',
) {
  const { page, scene, studio, workType, suppressed } = route;
  useEffect(() => {
    if (!active || suppressed || !root.current || typeof IntersectionObserver === 'undefined') return;
    const cards = root.current.querySelectorAll<HTMLElement>('[data-studio-position]');
    const visible = new Set<HTMLElement>();
    let disposed = false;
    const flush = () => {
      if (disposed || document.hidden) return;
      for (const card of visible) {
        if (!root.current?.contains(card)) continue;
        const position = Number(card.dataset.studioPosition);
        const template = card.dataset.motionTemplate;
        if (kind === 'motion' && !template) continue;
        trackV2ElementViewed({
          page, ...(scene && { scene }), position,
          ...(kind === 'design'
            ? { area: 'design_studio', element: 'design_module_select' }
            : { area: 'template_library', element: 'use_template', template_id: template }),
        }, { studio, workType, viewKey: kind === 'design' ? 'design_slot_' + position : undefined });
      }
      visible.clear();
    };
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const card = entry.target as HTMLElement;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.5) visible.add(card);
        else visible.delete(card);
      }
      flush();
    }, { threshold: 0.5 });
    cards.forEach(card => observer.observe(card));
    document.addEventListener('visibilitychange', flush);
    return () => {
      disposed = true;
      observer.disconnect();
      document.removeEventListener('visibilitychange', flush);
    };
  }, [active, suppressed, root, kind, listKey, page, scene, studio, workType]);
}

type Source = 'prompt' | 'random_inspiration' | 'starter_prompt' | 'use_template' | 'manual' | 'paste';
type Origin = { source: Source; visit: string; template_id?: string; edited: boolean };

export function resolveStudioEntryMode(
  enabled: boolean, activeModeId: string | undefined,
): 'motion' | 'design' | null {
  if (!enabled) return null;
  if (activeModeId === 'motion' || activeModeId === 'design') return activeModeId;
  return null;
}

export function useStudioEntryTracking(
  route: ResolvedV2RouteContext, mode: 'motion' | 'design' | null, scope: string,
) {
  const { page, scene, studio, workType, suppressed } = route;
  const origin = useRef<Origin | null>(null);
  const recordEdit = useRef<((hasText: boolean) => void) | null>(null);
  const host = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    origin.current = null;
    const node = host.current;
    if (!node || suppressed || mode !== 'motion') return;
    // Lexical may handle paste without a DOM input event. Only count a changed snapshot.
    let pending: 'manual' | 'paste' | undefined;
    let replace = false;
    const capture = (event: Event) => {
      const editor = event.target;
      if (!(editor instanceof HTMLElement) || !editor.matches('.om-sa-composer-editor')) return;
      if (event.type === 'paste' && !(event as ClipboardEvent).clipboardData?.types.includes('text/plain')) return;
      const selection = editor.ownerDocument.getSelection();
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
      replace ||= !!range && !range.collapsed && editor.contains(range.startContainer)
        && editor.contains(range.endContainer) && range.cloneContents().textContent === editor.textContent;
      if (event.type === 'paste' || (event as InputEvent).inputType === 'insertFromPaste') pending = 'paste';
      else pending ??= 'manual';
      setTimeout(() => { pending = undefined; replace = false; }, 0);
    };
    const events = ['beforeinput', 'input', 'paste'];
    events.forEach(name => node.addEventListener(name, capture, true));
    recordEdit.current = (hasText: boolean) => {
      if (!pending || !isTrackingV2Active()) return;
      const visit = getV2VisitId();
      const prev = origin.current;
      if (!hasText) origin.current = null;
      else if (replace || !prev || prev.visit !== visit) origin.current = { visit, source: pending, edited: false };
      else if (prev.source !== 'manual' && prev.source !== 'paste') prev.edited = true;
      pending = undefined;
      replace = false;
    };
    return () => {
      recordEdit.current = null;
      events.forEach(name => node.removeEventListener(name, capture, true));
    };
  }, [mode, scope, suppressed, page, scene, studio, workType]);
  return useMemo(() => {
    const context = { studio, workType };
    const location = { page, ...(scene && { scene }) };
    const pick = (source: Exclude<Source, 'manual' | 'paste'>, template_id?: string) => {
      if (suppressed || mode !== 'motion' || !isTrackingV2Active()) return;
      origin.current = { source, visit: getV2VisitId(), template_id, edited: false };
    };
    return {
      host, recordEdit, pick,
      template(template_id: string, position: number) {
        if (suppressed || mode !== 'motion') return;
        pick('use_template', template_id);
        trackV2ElementClicked({ ...location, area: 'template_library', element: 'use_template',
          template_id, position }, context);
      },
      scene(value: string, position: number, clear: boolean, traceId?: string) {
        if (suppressed || mode !== 'motion') return;
        trackV2ElementClicked({ ...location, area: 'composer', element: clear ? 'scene_clear' : 'scene_select',
          option_value: sanitizeSnakeEnum(value), position }, { ...context, traceId });
      },
      send(element: 'send_button' | 'send_enter', designModule: string) {
        if (suppressed || !mode || !isTrackingV2Active()) return;
        const current = mode === 'motion' && origin.current?.visit === getV2VisitId() ? origin.current : null;
        const option = mode === 'design' ? sanitizeSnakeEnum(designModule)
          : current ? current.source + (current.edited ? '_edited' : '') : 'unknown';
        trackV2ElementClicked({ ...location, area: 'composer', element, option_value: option,
          ...(current?.template_id && { template_id: current.template_id }) }, context);
      },
    };
  }, [mode, suppressed, page, scene, studio, workType]);
}

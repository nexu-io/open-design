import { Button } from 'open-design-ui/button';
import { useStudioCardViews } from './studioEntryTracking';
import { useEffect, useRef } from 'react';
import { designScenarios, type DesignScenarioId } from '../../../shared/design-project';
import { ensureActiveLocaleNamespaces, useI18n } from '../i18n/I18n';
import { useV2RouteContext } from '../router/V2RouteContext';
import { trackDesignModuleSelect } from './designModuleTracking';

export type DesignDeckModuleId = 'image' | DesignScenarioId;

const DESIGN_DECK_ORDER: readonly DesignDeckModuleId[] = [
  'prototype',
  'image',
  'mobile-app',
  'deck',
  'poster',
  'web-clone',
  'live-artifact',
  'webgl',
  'document',
];

const DESIGN_PRIMARY_DECK_COUNT = 5;

export const DESIGN_DECK_ITEMS = DESIGN_DECK_ORDER.map(id => {
  if (id === 'image') {
    return { id, label: 'Image design', hint: 'Posters, illustrations, product visuals & edits' } as const;
  }
  return designScenarios.find(scenario => scenario.id === id)!;
});

/** Top 5 Design Studio modules surfaced in the landing tab bar to mirror Motion Studio's 5-tab layout. */
const DESIGN_PRIMARY_DECK_ITEMS = DESIGN_DECK_ITEMS.slice(0, DESIGN_PRIMARY_DECK_COUNT);

/** Localized Tab-to-fill placeholder prompts shown directly inside the Design Studio composer per module. */
export const DESIGN_MODULE_EXAMPLE_PROMPTS: Record<DesignDeckModuleId, string> = {
  prototype: 'Build a responsive AI product landing page with interactive feature switcher, pricing toggle, and customer proof.',
  image: 'Generate a studio-lit matte ceramic wireless speaker hero visual with warm rim lighting on a dark slate surface.',
  'mobile-app': 'Prototype a mobile fitness coaching app covering goal setup, weekly plans, workout check-ins and progress review.',
  deck: 'Create an 8-slide investor pitch deck covering problem, solution, traction KPIs, and roadmap with speaker notes.',
  poster: 'Design a vertical 3:4 launch poster with bold editorial typography, high-contrast focal art, and clear event details.',
  'web-clone': 'Rebuild a modern developer-tool landing page as clean, responsive, editable HTML with interactive tabs.',
  'live-artifact': 'Create a live sales dashboard driven by data.json with KPIs, a trend chart and a top-accounts table.',
  webgl: 'Build a WebGL2 hero with a flowing particle field that reacts to the pointer and scroll.',
  document: 'Draft a one-page resume for a senior product designer with summary, experience, skills and selected work.',
};

export function designModuleExamplePrompt(designFormat: string | undefined, designScenario: DesignScenarioId): string {
  return DESIGN_MODULE_EXAMPLE_PROMPTS[designFormat === 'image' ? 'image' : designScenario];
}

/**
 * Minimal architectural line-and-accent glyphs for Design Studio.
 * Restrained 1.6px optical strokes stay monochrome at rest and highlight a single
 * focal element via `--scene-icon-accent` on hover or selection.
 */
export function DesignDeckArtwork({ id }: { id: DesignDeckModuleId }) {
  const accent = 'var(--scene-icon-accent, currentColor)';
  return (
    <svg
      width="100%"
      height="100%"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {id === 'prototype' && (
        <>
          <path d="M19 11V7.2a2.7 2.7 0 0 0-2.7-2.7H6.2A2.7 2.7 0 0 0 3.5 7.2v7.6a2.7 2.7 0 0 0 2.7 2.7H11" />
          <path d="M13.6 12.2 20.5 15.1l-3 1.1-1.1 3-2.8-7Z" fill={accent} stroke="none" />
        </>
      )}
      {id === 'image' && (
        <>
          <path d="M12.5 4.5H6.7A2.7 2.7 0 0 0 4 7.2v10.1A2.7 2.7 0 0 0 6.7 20h10.1a2.7 2.7 0 0 0 2.7-2.7v-5.8" />
          <path d="M4.6 16.5c2.9-3.1 5.6-3.1 8.5 0 1.4 1.5 3.1 1.7 5.8.1" opacity="0.72" />
          <path d="M18.2 2.4 19.1 5l2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9.9-2.6Z" fill={accent} stroke="none" />
        </>
      )}
      {id === 'mobile-app' && (
        <>
          <rect x="4.5" y="2.8" width="11.2" height="18.4" rx="2.6" />
          <line x1="8.2" y1="17.8" x2="12" y2="17.8" opacity="0.72" />
          <path d="M18.6 6.2a1.8 1.8 0 0 1 1.2 1.7v8.2a1.8 1.8 0 0 1-1.2 1.7" stroke={accent} />
        </>
      )}
      {id === 'deck' && (
        <>
          <rect x="3.2" y="4.4" width="17.6" height="12.2" rx="2.6" />
          <path d="M12 16.6v3.2M9.2 19.8h5.6" opacity="0.72" />
          <path d="M10.4 8.3 15 10.5l-4.6 2.2V8.3Z" fill={accent} stroke="none" />
        </>
      )}
      {id === 'poster' && (
        <>
          <rect x="4.4" y="3.2" width="15.2" height="17.6" rx="2.4" />
          <path d="M9.2 13.6 12 6.8l2.8 6.8" stroke={accent} />
          <line x1="10.2" y1="11.5" x2="13.8" y2="11.5" stroke={accent} />
          <line x1="8.4" y1="17.2" x2="15.6" y2="17.2" opacity="0.72" />
        </>
      )}
      {id === 'web-clone' && (
        <>
          <path d="M15.5 7.5V6.2A2.2 2.2 0 0 0 13.3 4H5.7a2.2 2.2 0 0 0-2.2 2.2v7.6A2.2 2.2 0 0 0 5.7 16H7" opacity="0.58" />
          <rect x="8.5" y="8.5" width="12" height="11.5" rx="2.4" />
          <circle cx="12" cy="12" r="1.4" fill={accent} stroke="none" />
        </>
      )}
      {id === 'live-artifact' && (
        <>
          <rect x="3.2" y="4.5" width="17.6" height="15" rx="2.8" />
          <path d="M6.8 14.5 10.2 11l3 2.4 3.8-4.4" stroke={accent} />
          <circle cx="17" cy="9" r="1.5" fill={accent} stroke="none" />
        </>
      )}
      {id === 'document' && (
        <>
          <path d="M14 3.2H7.4A2.4 2.4 0 0 0 5 5.6v12.8a2.4 2.4 0 0 0 2.4 2.4h9.2a2.4 2.4 0 0 0 2.4-2.4V8.2L14 3.2Z" />
          <path d="M14 3.2v3.6a1.4 1.4 0 0 0 1.4 1.4H19" stroke={accent} />
          <line x1="8.8" y1="13" x2="15.2" y2="13" opacity="0.7" />
          <line x1="8.8" y1="16.4" x2="13" y2="16.4" opacity="0.7" />
        </>
      )}
      {id === 'webgl' && (
        <>
          <path d="M12 3.2 19.6 7.6v8.8L12 20.8 4.4 16.4V7.6L12 3.2Z" />
          <path d="M4.4 7.6 12 12l7.6-4.4M12 12v8.8" opacity="0.65" />
          <circle cx="12" cy="12" r="1.9" fill={accent} stroke="none" />
        </>
      )}
    </svg>
  );
}

export function DesignModuleDeck({
  active = true,
  isHtml,
  activeScenario,
  onSelectImage,
  onSelectScenario,
  showSweep = false,
}: {
  active?: boolean;
  isHtml: boolean;
  activeScenario: DesignScenarioId;
  onSelectImage: () => void;
  onSelectScenario: (scenario: DesignScenarioId) => void;
  showSweep?: boolean;
}) {
  const { t, locale } = useI18n();
  const routeCtx = useV2RouteContext({ page: 'home', scene: 'design', studio: 'super_agent', workType: 'design' });

  const deck = useRef<HTMLDivElement>(null);
  useStudioCardViews(deck, routeCtx, 'design', active);
  useEffect(() => {
    void ensureActiveLocaleNamespaces(['design', 'assets']).catch(() => {});
  }, [locale]);

  return (
    <div
      ref={deck}
      className="om-sa-design-module-strip om-sa-design-deck"
      data-sweep={showSweep || undefined}
      role="group"
      aria-label={t('Design module')}
    >
      {DESIGN_PRIMARY_DECK_ITEMS.map((item, index) => {
        const selected = item.id === 'image' ? !isHtml : (isHtml && activeScenario === item.id);
        return (
          <Button
            key={item.id}
            variant="plain"
            type="button"
            className="om-sa-design-module-card om-sa-design-deck-card"
            data-slot={index}
            data-studio-position={index + 1}
            aria-pressed={selected}
            data-active={selected || undefined}
            onClick={() => {
              if (!selected) trackDesignModuleSelect(routeCtx, item.id, { area: 'design_studio', position: index + 1 });
              if (item.id === 'image') onSelectImage();
              else onSelectScenario(item.id);
            }}
          >
            <span className="om-sa-design-deck-art" aria-hidden="true">
              <DesignDeckArtwork id={item.id} />
            </span>
            <span className="om-sa-design-deck-label">{t(item.label)}</span>
          </Button>
        );
      })}
    </div>
  );
}

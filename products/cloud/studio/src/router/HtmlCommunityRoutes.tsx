import { useEffect, useRef } from 'react';
import type { HtmlCommunityItem } from '../../../shared/html-community';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { useI18n, type Translate } from '../i18n/I18n';
import { queueSuperAgentHandoff } from '../motion/superAgentHandoff';
import type { WorkspacePage, WorkspacePagePatch } from '../motion/workspacePageRouting';
import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { LazyHtmlCommunityPage, LazyProfilePage } from './lazyPages';
import { RouteSurface } from './RouteViewportSettings';

function buildHtmlRemixHandoff(item: HtmlCommunityItem, locale: string, t: Translate): SuperAgentHandoffPayload {
  const target = item.remixTarget;
  const mode: NonNullable<SuperAgentHandoffPayload['mode']> =
    target?.mode === 'game' || item.category === 'games'
      ? 'game'
      : target?.mode === 'motion' || item.category === 'motion-3d'
        ? 'motion'
        : target?.mode === 'deck' || item.category === 'decks-reports'
          ? 'deck'
          : 'design';
  const localized = item.i18n?.[locale as keyof NonNullable<HtmlCommunityItem['i18n']>];
  const localizedTitle = localized?.title?.trim() || item.title;
  const localizedDesc = localized?.description?.trim() || item.description;
  const rawPreviewHref = item.previewUrl || item.shareUrl || undefined;
  const previewHref =
    rawPreviewHref && rawPreviewHref.startsWith('/') && typeof window !== 'undefined' && window.location?.origin
      ? `${window.location.origin}${rawPreviewHref}`
      : rawPreviewHref;

  const attachmentKind: SuperAgentResourceAttachment['kind'] =
    item.sourceKind === 'game-template'
      ? 'game-project'
      : item.sourceKind === 'motion-template'
        ? 'motion-template'
        : 'design-template';

  const attachment: SuperAgentResourceAttachment = {
    id: target?.templateId || item.id,
    kind: attachmentKind,
    title: localizedTitle,
    ...(item.authorName ? { subtitle: item.authorName } : {}),
    ...(item.coverUrl || previewHref ? { previewUrl: item.coverUrl || previewHref } : {}),
    ...(item.tags.length > 0 ? { tags: item.tags.slice(0, 6) } : {}),
  };

  const prompt = t(
    'Remix "{title}" — keep its core structure and customize it as follows:',
    { title: localizedTitle },
  );

  const hiddenLines = [
    `Remix reference OpenDesign Explore item: "${item.title}" (id="${item.id}", category="${item.category}", sourceKind="${item.sourceKind}").`,
    target?.templateId ? `Template ID: "${target.templateId}".` : '',
    previewHref ? `Reference preview URL: ${previewHref}` : '',
    localizedDesc ? `Reference summary: ${localizedDesc}` : '',
    item.tags.length > 0 ? `Tags: ${item.tags.join(', ')}` : '',
    target?.prompt ? `Base remix brief: ${target.prompt}` : '',
    'Help the user remix and customize this template cleanly into a new editable artifact and present it in the Artifact Viewer.',
  ].filter(Boolean);

  return {
    prompt,
    hiddenInstructions: hiddenLines.join('\n'),
    attachments: [attachment],
    ...(!getCachedCloudDisklessMode() && previewHref
      ? {
          initialArtifact: {
            kind: 'web',
            title: localizedTitle,
            ...(item.authorName ? { subtitle: item.authorName } : {}),
            url: previewHref,
            previewUrl: previewHref,
          },
        }
      : {}),
    title: `Remix · ${localizedTitle}`,
    mode,
    newChat: true,
    autoSend: false,
    interactionTrack: 'direct',
    supportsChoiceCard: false,
  };
}

function runSmoothRouteTransition(fn: () => void) {
  const reduced = typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const doc = typeof document !== 'undefined'
    ? (document as Document & { startViewTransition?: (cb: () => void) => unknown })
    : null;
  if (!reduced && typeof doc?.startViewTransition === 'function') {
    try {
      doc.startViewTransition(fn);
      return;
    } catch {
      // fail-open: view transitions may be unavailable or aborted; fall back to direct navigation
    }
  }
  fn();
}

export function HtmlCommunityRoutes({
  page,
  locale,
  navigatePage,
  openMcp,
  onNotify,
}: {
  page: WorkspacePage;
  locale: string;
  navigatePage: (patch: WorkspacePagePatch, replace?: boolean, mode?: 'from-page' | 'keep') => void;
  openMcp: (client?: never, example?: string, fromPage?: boolean) => void;
  onNotify?: (message: string, variant?: 'info' | 'error') => void;
}) {
  const { t } = useI18n();
  const openedFromList = useRef(false);
  useEffect(() => {
    if (!page.htmlCommunityItem) openedFromList.current = false;
  }, [page.htmlCommunityItem]);
  // Opening a work adds one history entry. Switching works reuses it, so Back always returns to the list.
  const handleItemRouteChange = (itemId: string | null) => {
    if (!itemId && openedFromList.current) {
      openedFromList.current = false;
      window.history.back();
      return;
    }
    const opening = Boolean(itemId) && !page.htmlCommunityItem;
    if (opening) openedFromList.current = true;
    navigatePage({ htmlCommunity: true, htmlCommunityItem: itemId }, !opening);
  };
  const handleRemix = (item: HtmlCommunityItem) => {
    const handoff = buildHtmlRemixHandoff(item, locale, t);
    queueSuperAgentHandoff(handoff);
    runSmoothRouteTransition(() => {
      navigatePage(
        { superAgent: true, superAgentChat: null, superAgentMode: handoff.mode, templates: false },
        false,
        'from-page',
      );
    });
  };

  return (
    <>
      {page.htmlCommunity && (
        <div className="om-explore-host om-route-surface">
          <RouteSurface surface="html-community" domain="platform">
            <LazyHtmlCommunityPage
              initialItemId={page.htmlCommunityItem}
              initialTopic={page.htmlCommunityTopic}
              workspaceRail={Boolean(page.workspaceRail)}
              onItemRouteChange={handleItemRouteChange}
              onRemixItem={handleRemix}
              onOpenProfile={() => navigatePage({ profile: true, profileTab: 'links', settings: null, templates: false })}
              onOpenMcp={() => openMcp(undefined, undefined, true)}
              onNotify={onNotify}
            />
          </RouteSurface>
        </div>
      )}
      {page.profile && (
        <div className="om-explore-host om-route-surface">
          <RouteSurface surface="profile" domain="platform">
            <LazyProfilePage
              initialTab={page.profileTab}
              onTabChange={(profileTab) => navigatePage({ profileTab }, true)}
              onOpenHtmlCommunity={(topicTag?: string) =>
                navigatePage(
                  { htmlCommunity: true, htmlCommunityItem: null, htmlCommunityTopic: topicTag ?? null, settings: null, templates: false },
                )}
              onRemixItem={handleRemix}
              onNotify={onNotify}
            />
          </RouteSurface>
        </div>
      )}
    </>
  );
}

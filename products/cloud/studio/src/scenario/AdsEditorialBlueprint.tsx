import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import { mediaEditorDestination, type StudioDestination } from '../motion/creativeStudios';
import { reportAdsClick } from './adsTracking';
import type { CinemaLightboxState } from './AdsCinemaLightbox';
import type { AgentTask } from './useScenarioAgentTask';
import { RiEditLine, RiFullscreenLine, RiMovieLine, RiPlayFill } from 'open-design-ui/icons';

export type OutputFilterTab = 'all' | 'video' | 'page' | 'image' | 'social';

type EditorialKitSlot = {
  id: string;
  slotRole: 'tall' | 'hero' | 'banner' | 'feed' | 'square' | 'detail';
  category: 'video' | 'page' | 'image' | 'social';
  channel: string;
  title: string;
  size: string;
  ratio: string;
  img?: string;
  video?: string;
  poster?: string;
  isBlueprint?: boolean;
};

export function AdsEditorialBlueprint({
  scenarioId,
  outputFilterTab,
  onSelectFilterTab,
  productPreviewThumb,
  productLabel,
  agentWorking,
  agentTask,
  onOpenAgentChat,
  onOpenStudioScene,
  onOpenLightbox,
}: {
  scenarioId?: string;
  outputFilterTab: OutputFilterTab;
  onSelectFilterTab: (tab: OutputFilterTab) => void;
  productPreviewThumb: string | null;
  productLabel: string;
  agentWorking: boolean;
  agentTask: AgentTask | null;
  onOpenAgentChat?: (chatId: string) => void;
  onOpenStudioScene?: (target: StudioDestination, prompt: string) => void;
  onOpenLightbox: (next: CinemaLightboxState) => void;
}) {
  const { t } = useI18n();

  const editorialSlots: EditorialKitSlot[] = [
    {
      id: 'tall-video',
      slotRole: 'tall',
      category: 'video',
      channel: t('TikTok / IG Reels · Short Film'),
      title: t('Vertical Promo Short'),
      size: '9:16 · 1080×1920',
      ratio: '9:16',
      isBlueprint: true,
    },
    {
      id: 'hero-page',
      slotRole: 'hero',
      category: 'page',
      channel: t('Shopify Storefront · Hero PDP'),
      title: t('Storefront Landing Page'),
      size: '16:9 · 1920×1080',
      ratio: '16:9',
      isBlueprint: true,
    },
    {
      id: 'wide-banner',
      slotRole: 'banner',
      category: 'page',
      channel: t('Website · Campaign Banner'),
      title: t('Campaign Banner'),
      size: '2.6:1 · 2048×788',
      ratio: '2.6:1',
      isBlueprint: true,
    },
    {
      id: 'social-feed',
      slotRole: 'feed',
      category: 'social',
      channel: t('Instagram · Feed Post'),
      title: t('Social Feed Visual'),
      size: '4:5 · 1080×1350',
      ratio: '4:5',
      isBlueprint: true,
    },
    {
      id: 'studio-hero',
      slotRole: 'square',
      category: 'image',
      channel: t('Amazon / Shopify · Studio Hero'),
      title: t('Product Source / Studio Slot'),
      size: '1:1 · 2048×2048',
      ratio: '1:1',
      img: productPreviewThumb ?? undefined,
      isBlueprint: !productPreviewThumb,
    },
    {
      id: 'spec-card',
      slotRole: 'detail',
      category: 'image',
      channel: t('PDP · Feature Spec Card'),
      title: t('Feature Breakdown Card'),
      size: '1:1 · 2048×2048',
      ratio: '1:1',
      isBlueprint: true,
    },
  ];

  const filterTabs: readonly { id: OutputFilterTab; label: string }[] = [
    { id: 'all', label: t('All') },
    { id: 'video', label: t('Video') },
    { id: 'page', label: t('Pages & Banner') },
    { id: 'social', label: t('Social') },
    { id: 'image', label: t('Product Shots') },
  ];

  const filteredSlots = outputFilterTab === 'all'
    ? editorialSlots
    : editorialSlots.filter(slot => slot.category === outputFilterTab);

  const previewableItems = editorialSlots
    .filter(slot => Boolean(slot.video || slot.img))
    .map(slot => ({
      id: slot.id,
      src: (slot.video ?? slot.img)!,
      isVideo: Boolean(slot.video),
      poster: slot.poster,
      title: slot.title,
      channel: slot.channel,
      size: slot.size,
    }));

  const openRefineInMediaStudio = (kind: 'image' | 'video', channel: string, size: string, slotId?: string) => {
    if (!onOpenStudioScene) return;
    reportAdsClick('ads_workbench', 'open_in_studio', {
      sceneId: scenarioId,
      filterValue: slotId,
      modality: kind,
    });
    const prompt = t('Refine {channel} ({size}) for {product}', {
      channel,
      size,
      product: productLabel,
    });
    onOpenStudioScene(
      mediaEditorDestination(kind === 'video' ? 'text-to-video' : 'text-to-image'),
      prompt,
    );
  };

  const openSlotLightbox = (slot: EditorialKitSlot) => {
    const slotWorkType = slot.category === 'page' ? 'website' : slot.video || slot.category === 'video' ? 'motion' : 'design';
    const idx = previewableItems.findIndex(entry => entry.id === slot.id);
    if (idx >= 0) {
      reportAdsClick('ads_workbench', 'open_asset', {
        sceneId: scenarioId,
        filterValue: slot.id,
        modality: slot.video ? 'video' : 'image',
        workType: slotWorkType,
      });
      onOpenLightbox({ items: previewableItems, index: idx });
      return;
    }
    if (agentWorking && agentTask && onOpenAgentChat) {
      reportAdsClick('ads_workbench', 'continue_in_agent', {
        sceneId: scenarioId,
        filterValue: slot.id,
        workType: slotWorkType,
      });
      onOpenAgentChat(agentTask.chatId);
      return;
    }
    const refineKind: 'image' | 'video' = slot.video || slot.category === 'video' ? 'video' : 'image';
    openRefineInMediaStudio(refineKind, slot.channel, slot.size, slot.id);
  };

  const renderEditorialSlot = (slot: EditorialKitSlot) => {
    const refineKind: 'image' | 'video' = slot.video || slot.category === 'video' ? 'video' : 'image';
    return (
      <figure
        key={slot.id}
        className={`om-ads-ed-card om-ads-ed-card--${slot.slotRole}`}
        data-blueprint={slot.isBlueprint ? 'true' : undefined}
      >
        <div
          className="om-ads-ed-frame"
          role="button"
          tabIndex={0}
          onClick={() => openSlotLightbox(slot)}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              openSlotLightbox(slot);
            }
          }}
        >
          {slot.video ? (
            <>
              <video
                src={slot.video}
                poster={slot.poster}
                muted
                loop
                playsInline
                autoPlay
                preload="metadata"
              />
              <div className="om-ads-ed-hover-bar">
                {onOpenStudioScene && (
                  <Button
                    variant="plain"
                    type="button"
                    className="om-ads-ed-refine-pill"
                    data-refine-in-studio="video"
                    onClick={event => {
                      event.stopPropagation();
                      openRefineInMediaStudio('video', slot.channel, slot.size, slot.id);
                    }}
                  >
                    <RiMovieLine size={12} />
                    <span>{t('Edit video')}</span>
                  </Button>
                )}
                <span className="om-ads-ed-hover-action" aria-hidden="true">
                  <RiPlayFill size={13} />
                </span>
              </div>
            </>
          ) : slot.img ? (
            <>
              <img src={slot.img} alt={slot.title} loading="lazy" />
              <div className="om-ads-ed-hover-bar">
                {onOpenStudioScene && (
                  <Button
                    variant="plain"
                    type="button"
                    className="om-ads-ed-refine-pill"
                    data-refine-in-studio="image"
                    onClick={event => {
                      event.stopPropagation();
                      openRefineInMediaStudio('image', slot.channel, slot.size, slot.id);
                    }}
                  >
                    <RiEditLine size={12} />
                    <span>{t('Edit image')}</span>
                  </Button>
                )}
                <span className="om-ads-ed-hover-action" aria-hidden="true">
                  <RiFullscreenLine size={13} />
                </span>
              </div>
            </>
          ) : (
            <div
              className="om-ads-ed-blueprint"
              data-refine-in-studio={!agentWorking && onOpenStudioScene ? refineKind : undefined}
            >
              <span className="om-ads-ed-blueprint-ratio" lang="en">{slot.ratio}</span>
              <span className="om-ads-ed-blueprint-hint">
                {agentWorking
                  ? t('Generating in Super Agent…')
                  : refineKind === 'video'
                    ? t('Open Video Studio')
                    : t('Open Image Studio')}
              </span>
            </div>
          )}
        </div>
        <figcaption className="om-ads-ed-meta">
          <span className="om-ads-channel-badge om-ads-ed-channel">{slot.channel}</span>
          <span className="om-ads-size-badge om-ads-ed-size" lang="en">{slot.size}</span>
        </figcaption>
      </figure>
    );
  };

  return (
    <div className="om-ads-ed-landing" data-delivery-showcase="planned">
      <div className="om-ads-ed-toolbar">
        <div className="om-ads-ed-tabs" role="tablist" aria-label={t('Filter deliverables by channel')}>
          {filterTabs.map(tab => (
            <Button
              variant="plain"
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={outputFilterTab === tab.id}
              className="om-ads-ed-tab"
              onClick={() => {
                if (tab.id !== outputFilterTab) {
                  reportAdsClick('ads_workbench', 'category_select', { sceneId: scenarioId, filterValue: tab.id });
                }
                onSelectFilterTab(tab.id);
              }}
            >
              <span>{tab.label}</span>
            </Button>
          ))}
        </div>
        <span className="om-ads-ed-status-caption">
          {agentWorking
            ? t('Super Agent is generating deliverables — assets will appear here automatically')
            : agentTask && onOpenAgentChat
              ? t('No deliverables saved yet · Continue in chat above or click a slot to create individually')
              : t('No saved deliverables yet · Return to Marketing Studio to generate with a link or product photo')}
        </span>
      </div>

      {outputFilterTab === 'all' ? (
        <div className="om-ads-ed-bento4" data-omnichannel-landing-grid="">
          <div className="om-ads-ed-bento4-col om-ads-ed-bento4-col--tall">
            {renderEditorialSlot(editorialSlots[0])}
          </div>
          <div className="om-ads-ed-bento4-col om-ads-ed-bento4-col--hero-stack">
            {renderEditorialSlot(editorialSlots[1])}
            {renderEditorialSlot(editorialSlots[2])}
          </div>
          <div className="om-ads-ed-bento4-col om-ads-ed-bento4-col--feed">
            {renderEditorialSlot(editorialSlots[3])}
          </div>
          <div className="om-ads-ed-bento4-col om-ads-ed-bento4-col--squares">
            {renderEditorialSlot(editorialSlots[4])}
            {renderEditorialSlot(editorialSlots[5])}
          </div>
        </div>
      ) : (
        <div className="om-ads-ed-filtered-grid" data-omnichannel-landing-grid="">
          {filteredSlots.map(slot => renderEditorialSlot(slot))}
        </div>
      )}
    </div>
  );
}

import { Button } from 'open-design-ui/button';
import { defaultCapabilities, findCapability, listCapabilitiesForChannel, type CapabilityDefinition } from '../../../shared/capability-registry';
import { hasFreeWalletMediaAccess } from '../../../shared/gateway';
import { openDesignVideoModels } from '../../../shared/video-features';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { capabilityScene, sceneDestination, studioScenes, supportsScene, type StudioDestination, type StudioScene } from './creativeStudios';
import { generationMenuModels, imageModelBadge, isOpenDesignProvider } from './imageMenuModels';
import { MegaMenuColumn } from './ImageMegaMenu';
import { isUnifiedCloudGateway } from './ProviderSetupNotice';
import { MEGA_MENU_DEMO_POSTERS } from './skillCoverMedia';
import { ModelAvatar } from './settingsPrimitives';
import type { useMediaCatalog } from './useMediaCatalog';
import speakerRoom from './scene-art/speaker-room.webp';
import speakerStudio from './scene-art/speaker-studio.webp';
import { RiArrowRightSFill, RiCameraLine, RiImageLine, RiPlayFill } from 'open-design-ui/icons';

function MenuBadge({ label }: { label: string }) {
  const { t } = useI18n();
  return <span className="om-image-menu-badge" data-tone={label === 'New' ? 'new' : label === 'Popular' ? 'top' : 'soon'}>{t(label)}</span>;
}

const findScene = (id: StudioScene['id']) => studioScenes.find(scene => scene.id === id)!;
const textVideoScene = findScene('text-to-video');
const imageVideoScene = findScene('image-to-video');
const cameraScene = findScene('video-camera-control');

const topScenes = [
  [textVideoScene, 'text'],
  [imageVideoScene, 'first-frame'],
  [cameraScene, 'camera'],
] as const;

function videoCapabilityScene(cap: CapabilityDefinition): StudioScene {
  if (cap.id === 'camera-control') return findScene('video-camera-control');
  if (cap.id === 'multi-shot') return findScene('video-multi-shot');
  return studioScenes.find(scene => scene.id === cap.id) ?? capabilityScene(cap);
}

function VideoTileArt({ kind }: { kind: 'text' | 'first-frame' | 'camera' }) {
  const poster = kind === 'text' ? MEGA_MENU_DEMO_POSTERS['text-to-video']
    : kind === 'first-frame' ? MEGA_MENU_DEMO_POSTERS['image-to-video']
    : MEGA_MENU_DEMO_POSTERS['video-camera-control'];
  return <span className="om-scene-tile-art om-video-tile-art" aria-hidden="true">
    <img src={poster} alt="" />
    {kind === 'text' && <span className="om-video-demo-play"><RiPlayFill size={14} /></span>}
    {kind === 'first-frame' && <span className="om-video-demo-pill"><RiImageLine size={12} /><span>1st</span></span>}
    {kind === 'camera' && <span className="om-video-demo-pill"><RiCameraLine size={12} /><span>360°</span></span>}
  </span>;
}

export function VideoMegaMenu({ catalog, destination, onNavigate }: {
  catalog?: ReturnType<typeof useMediaCatalog>['catalog'];
  destination: StudioDestination | null;
  onNavigate: (destination: StudioDestination) => void;
}) {
  const { t } = useI18n();
  const capabilities = catalog?.capabilities ?? defaultCapabilities;
  const models = catalog?.models ?? [];
  const providers = catalog?.status.providers ?? [];
  const families = generationMenuModels(models, providers, textVideoScene);
  const pinned = models.find(model => model.id === destination?.model);
  // Non-feature scenes keep a compatible pinned model; feature scenes open without a pin so OpenDesign defaults apply.
  const openScene = (scene: StudioScene) => onNavigate(sceneDestination(scene, destination, pinned && supportsScene(pinned, scene) ? pinned.id : null));
  const openFeature = (scene: StudioScene) => onNavigate(sceneDestination(scene, destination, null));

  const startEndCap = findCapability('start-end-frames', capabilities);
  const startEndLive = Boolean(startEndCap && startEndCap.status === 'live' && startEndCap.channels.gui);

  const videoFeatureCaps = listCapabilitiesForChannel(capabilities, 'gui', {
    modality: 'video',
    includeComingSoon: true,
  }).filter(cap => !['text-to-video', 'image-to-video', 'camera-control', 'start-end-frames', 'native-audio', 'digital-human'].includes(cap.id));
  const liveVideoCaps = videoFeatureCaps.filter(cap => cap.status === 'live');
  const upcomingVideoCaps = videoFeatureCaps.filter(cap => cap.status === 'coming_soon');

  const anyOpenDesignReady = providers.some(
    provider => isOpenDesignProvider(provider.id) && provider.available && (provider.mediaEntitlement !== 'not-included' || hasFreeWalletMediaAccess(provider)),
  );
  const presentModelIds = new Set(families.flatMap(family => family.variants.map(variant => variant.modelId)));
  const unifiedCloudEmpty = isUnifiedCloudGateway(providers) && !anyOpenDesignReady;
  const pendingOpenDesign = unifiedCloudEmpty ? [] : openDesignVideoModels.filter(entry => !presentModelIds.has(entry.modelId));
  const modelItems = [
    ...families.map(family => {
      const pending = anyOpenDesignReady && !family.ready;
      const badge = pending ? 'Soon' : imageModelBadge(family.representative);
      return <Button key={family.key} variant="plain" className="om-nav-item om-media-mega-row"
        data-ready={family.ready || undefined} disabled={pending || undefined} aria-disabled={pending || undefined}
        onClick={() => onNavigate(sceneDestination(textVideoScene, destination, family.representative.id))}>
        <ModelAvatar name={family.label} modelId={family.representative.modelId} provider={{ id: family.representative.provider, custom: family.representative.source === 'custom' }} />
        <span className="om-media-mega-label">{family.label}</span>
        {badge && <MenuBadge label={badge} />}
      </Button>;
    }),
    ...pendingOpenDesign.map(entry => <Button key={'pending:' + entry.modelId} variant="plain" className="om-nav-item om-media-mega-row" disabled aria-disabled="true">
      <ModelAvatar name={entry.label} modelId={entry.modelId} provider={{ id: 'opendesign', custom: false }} />
      <span className="om-media-mega-label">{entry.label}</span>
      <MenuBadge label="Soon" />
    </Button>),
  ];

  return <div className="om-media-mega">
    <div className="om-media-menu-grid om-media-mega-entries">
      {topScenes.map(([scene, art]) => <Button variant="plain" key={scene.id} className="om-scene-tile"
        aria-current={destination?.scene.id === scene.id ? 'page' : undefined}
        onClick={() => scene.id === cameraScene.id ? openFeature(scene) : openScene(scene)}>
        <VideoTileArt kind={art} />
        <strong>{t(scene.label)}</strong>
      </Button>)}
      <Button variant="plain" className={startEndLive ? 'om-scene-tile' : 'om-scene-tile om-scene-tile-disabled'}
        disabled={!startEndLive} aria-disabled={!startEndLive || undefined}
        aria-current={startEndLive && destination?.scene.id === startEndCap!.id ? 'page' : undefined}
        onClick={startEndLive ? () => openFeature(videoCapabilityScene(startEndCap!)) : undefined}>
        <span className="om-scene-tile-art om-video-keyframes-demo">
          {!startEndLive && <MenuBadge label="Soon" />}
          <span className="om-video-keyframes-pair" aria-hidden="true">
            <img src={speakerStudio} alt="" />
            <RiArrowRightSFill size={14} />
            <img src={speakerRoom} alt="" />
          </span>
          <span className="om-video-keyframes-caption" aria-hidden="true">{t('A → B transition')}</span>
        </span>
        <strong>{t('Start & end frames')}</strong>
      </Button>
    </div>

    <div className="om-media-mega-columns">
      <MegaMenuColumn title={t('Features')} items={[
        ...liveVideoCaps.map(cap => {
          const target = videoCapabilityScene(cap);
          return <Button key={cap.id} variant="plain" className="om-nav-item om-media-mega-row"
            aria-current={destination?.scene.id === target.id ? 'page' : undefined}
            onClick={() => openFeature(target)}>
            <span className="om-image-menu-icon"><RemixIcon name={cap.icon} size={16} /></span>
            <span className="om-media-mega-label">{t(cap.title)}</span>
          </Button>;
        }),
        ...upcomingVideoCaps.map(cap => <Button key={cap.id} variant="plain" className="om-nav-item om-media-mega-row" disabled aria-disabled="true">
          <span className="om-image-menu-icon"><RemixIcon name={cap.icon} size={16} /></span>
          <span className="om-media-mega-label">{t(cap.title)}</span>
          <MenuBadge label="Soon" />
        </Button>),
      ]} />

      <MegaMenuColumn title={t('Models')} items={modelItems.length > 0 ? modelItems : [
        <p key="empty" className="om-muted om-media-mega-empty">{t('No models yet. Add a provider to see its models.')}</p>,
      ]} />
    </div>
  </div>;
}

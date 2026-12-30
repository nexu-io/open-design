import '../../../packages/design-system/studio/discovery.css';
import './sceneDiscovery.css';
import { Button } from 'open-design-ui/button';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { MotionEditorLink } from './MotionEditorLink';
import { MotionTemplateShelf } from './MotionTemplateShelf';
import { reportCreativeClick } from './exploreTracking';
import { BackToExploreButton } from './BackToExploreButton';
import { motionStudioCover } from './skillCatalog';
import { useSkillPreview } from './useSkillPreview';
import { StudioPromptBox } from './HomePromptBox';
import { queueSuperAgentHandoff } from './superAgentHandoff';
import { releaseMediaElement } from '../utils/releaseMediaElement';
import { isKnownCloudGuest, useIsKnownCloudGuest } from '../utils/cloudRuntime';
import { claimAutoResumePendingDraft, clearAuthPendingDraft, currentReturnToPath, matchesAuthReturnPath, readAuthPendingDraft, saveAuthPendingDraft } from './authRecoveryStore';
import { beginGuestAction } from './guestAction';
import { hasEntitlementModalListeners, openEntitlementModal } from './entitlementModalBus';
import { useOptionalWorkspaceChrome } from './WorkspaceChromeContext';
import './homeLanding.css';
import { publicUrl } from '../utils/publicBase';

/** Common motion jobs; each prefills a ready brief into a new Motion chat. */
const MOTION_SCENES = [
  { id: 'launch', icon: 'slideshow-line', label: 'Product launch', prompt: 'A 15-second launch video for my product' },
  { id: 'explainer', icon: 'film-line', label: 'Explainer', prompt: 'Turn these 3 product features into a 20-second explainer' },
  { id: 'logo', icon: 'sparkling-line', label: 'Logo animation', prompt: 'Animate my logo with a liquid-glass reveal' },
  { id: 'promo', icon: 'fire-line', label: 'Sale promo', prompt: 'A countdown video for our seasonal sale' },
  { id: 'typography', icon: 'font-size', label: 'Kinetic type', prompt: 'Kinetic typography for my podcast quote' },
  { id: 'social', icon: 'smartphone-line', label: 'Vertical short', prompt: 'A 9:16 vertical short announcing our new feature' },
];

const MOTION_HINTS = [
  'A 15-second launch video for my product',
  'Animate my logo with a liquid-glass reveal',
  'Turn these 3 product features into a 20-second explainer',
  'A countdown video for our seasonal sale',
  'Kinetic typography for my podcast quote',
];

function MotionHeroVideo({ src, poster, active }: { src: string; poster: string; active: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [readySrc, setReadySrc] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [inView, setInView] = useState(true);
  const [docVisible, setDocVisible] = useState(() => (typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'));
  const playableSrc = useSkillPreview(src, active && !failed, setFailed);
  const shouldPlay = active && inView && docVisible;

  useEffect(() => {
    setReadySrc(undefined);
    setFailed(false);
  }, [src]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibility = () => setDocVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    const video = ref.current;
    if (!video || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      entries => {
        const entry = entries[entries.length - 1];
        if (entry) setInView(entry.isIntersecting);
      },
      { threshold: 0.05 },
    );
    observer.observe(video);
    return () => observer.disconnect();
  }, [playableSrc]);

  useEffect(() => {
    const video = ref.current;
    if (!video || !playableSrc || failed) return;
    // Restore src when an <Activity> or StrictMode cycle re-attaches after releaseMediaElement().
    if (video.getAttribute('src') !== publicUrl(playableSrc)) {
      setReadySrc(undefined);
      video.setAttribute('src', playableSrc);
    }
    return () => releaseMediaElement(video);
  }, [playableSrc, failed]);

  useEffect(() => {
    const video = ref.current;
    if (!video || !playableSrc || failed) return;
    if (shouldPlay) {
      void video.play().catch(() => { /* Static poster remains visible when autoplay is blocked. */ });
    } else {
      video.pause();
    }
  }, [shouldPlay, playableSrc, failed]);

  if (!playableSrc || failed) return null;
  return (
    <video
      ref={ref}
      className="om-motion-hero-video"
      data-ready={readySrc === playableSrc || undefined}
      src={playableSrc}
      poster={poster}
      muted
      loop
      playsInline
      autoPlay={shouldPlay}
      preload="metadata"
      aria-hidden="true"
      onCanPlay={() => setReadySrc(playableSrc)}
      onPlaying={() => setReadySrc(playableSrc)}
      onError={() => setFailed(true)}
    />
  );
}

export function MotionStudioPage({ active, editorDisabled, onOpenEditor, onBackToExplore, onOpenAgent, onOpenSkill }: {
  active: boolean; editorDisabled: boolean; onOpenEditor: (projectId: string) => void; onBackToExplore?: () => void; onOpenAgent?: () => void; onOpenSkill?: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const chrome = useOptionalWorkspaceChrome();
  const cloudGuest = useIsKnownCloudGuest();
  const root = useRef<HTMLElement>(null);
  const [reducedMotion, setReducedMotion] = useState(() => (
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ));

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const pref = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(pref.matches);
    pref.addEventListener('change', onChange);
    return () => pref.removeEventListener('change', onChange);
  }, []);

  return <main ref={root} className="om-explore" aria-label={t('Motion templates')}>
    <div className="om-discovery-page">
    {onBackToExplore && <div><BackToExploreButton onClick={() => {
      reportCreativeClick('creative_studio', 'studio_bar', 'back_to_explore', { studio: 'motion' });
      onBackToExplore();
    }} /></div>}
    <header className="om-motion-hero">
      {motionStudioCover?.poster && <img className="om-motion-hero-art" src={motionStudioCover.poster} alt="" referrerPolicy="no-referrer" />}
      {!reducedMotion && motionStudioCover?.video && (
        <MotionHeroVideo
          src={motionStudioCover.video}
          poster={motionStudioCover.poster ?? ''}
          active={active}
        />
      )}
      <div className="om-motion-hero-inner">
        <h1>{t('Everyone can make motion videos')}</h1>
        <p>{t('Animate type and shapes, then edit their timing on the timeline.')}</p>
        {onOpenAgent && <>
          <div className="om-motion-scenes" role="group" aria-label={t('Scenes')}>
            {MOTION_SCENES.map(scene => <Button key={scene.label} variant="plain" type="button" className="om-motion-scene" onClick={() => {
              reportCreativeClick('creative_studio', 'studio_bar', 'select_scene', { studio: 'motion', navTarget: scene.id });
              const scenePrompt = t(scene.prompt);
              if (cloudGuest || chrome?.guestMode || isKnownCloudGuest()) {
                const returnTo = currentReturnToPath();
                const entryId = crypto.randomUUID();
                const persistDraft = () => saveAuthPendingDraft({
                  action: 'create_brief', instruction: scenePrompt, idempotencyKey: entryId,
                  returnTo,
                  autoResume: true,
                });
                if (!hasEntitlementModalListeners() && chrome?.startGuestSignIn) {
                  chrome.startGuestSignIn({ action: 'create_brief', instruction: scenePrompt, hookId: 'studio_generate' });
                  return;
                }
                persistDraft();
                const confirm = beginGuestAction(entryId, entryId);
                openEntitlementModal({
                  mode: 'guest',
                  hookId: 'studio_generate',
                  entryId,
                  returnTo,
                  preferPopup: true,
                  attribution: { studioId: 'motion' },
                  onBeforeAuthRedirect: persistDraft,
                  onAuthSuccess: () => {
                    const pending = readAuthPendingDraft();
                    if (!pending?.autoResume || pending.idempotencyKey !== entryId || !matchesAuthReturnPath(returnTo)) return;
                    // The scene owns in-place navigation. Redirects still resume through StudioPromptBox.
                    const autoSend = confirm() && Boolean(claimAutoResumePendingDraft(item => item.idempotencyKey === entryId));
                    if (!autoSend) clearAuthPendingDraft();
                    queueSuperAgentHandoff({ prompt: scenePrompt, mode: 'motion', newChat: true, autoSend });
                    onOpenAgent();
                  },
                });
                return;
              }
              queueSuperAgentHandoff({ prompt: scenePrompt, mode: 'motion', newChat: true, autoSend: true });
              onOpenAgent();
            }}><RemixIcon name={scene.icon} size={18} /><span>{t(scene.label, undefined, 'motion scene')}</span></Button>)}
          </div>
          <StudioPromptBox active={active} hints={MOTION_HINTS} mode="motion" onOpenAgent={onOpenAgent} label="Describe the video you want to make" />
        </>}
        <MotionEditorLink legacy onOpen={onOpenEditor} disabled={editorDisabled} />
      </div>
    </header>
    <MotionTemplateShelf key={locale} root={root} active={active} onOpenSkill={onOpenSkill} />
  </div></main>;
}

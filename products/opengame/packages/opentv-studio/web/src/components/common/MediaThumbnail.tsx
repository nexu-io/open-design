import { createContext, useContext, useEffect, useRef, useState, type ComponentProps, type MouseEventHandler } from 'react';

export const ThumbnailFallback = createContext(false);

const playPlaceholder = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><path fill="gray" d="M70 30v30l25-15z"/></svg>',
);

type Props = Omit<ComponentProps<'img'>, 'src' | 'onClick' | 'onLoadedMetadata'> & {
  src: string;
  kind?: 'image' | 'video';
  onClick?: MouseEventHandler<HTMLElement>;
  onLoadedMetadata?: ComponentProps<'video'>['onLoadedMetadata'];
  hasPlayButton?: boolean;
};

const MAX_VIDEO_METADATA_CONCURRENCY = 4;
let activeVideoLoads = 0;
const videoLoadQueue: Array<() => void> = [];

function acquireVideoLoadSlot(onGrant: () => void): () => void {
  let granted = false;
  let released = false;
  const grant = () => {
    if (released) return;
    granted = true;
    activeVideoLoads++;
    onGrant();
  };
  if (activeVideoLoads < MAX_VIDEO_METADATA_CONCURRENCY) {
    grant();
  } else {
    videoLoadQueue.push(grant);
  }
  return () => {
    if (released) return;
    released = true;
    if (granted) {
      activeVideoLoads = Math.max(0, activeVideoLoads - 1);
      const next = videoLoadQueue.shift();
      if (next) next();
    } else {
      const idx = videoLoadQueue.indexOf(grant);
      if (idx >= 0) videoLoadQueue.splice(idx, 1);
    }
  };
}

function VideoFrame({ src, alt, className, onClick, onLoadedMetadata, loading }: Props) {
  const ref = useRef<HTMLVideoElement>(null);
  // RecoverableMedia starts its timeout at mount. Even an offscreen eager
  // thumbnail must deliver its first loadedmetadata before we can detach it.
  const [awaitingMetadata, setAwaitingMetadata] = useState(loading === 'eager');
  const [visible, setVisible] = useState(loading === 'eager');
  const [slotGranted, setSlotGranted] = useState(false);
  const [settled, setSettled] = useState(false);
  const releaseSlotRef = useRef<(() => void) | null>(null);
  const wantAttach = visible || awaitingMetadata;
  const attached = wantAttach && (slotGranted || settled);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    const observer = new IntersectionObserver(entries => {
      setVisible(entries[entries.length - 1].isIntersecting);
    });
    observer.observe(video);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!wantAttach || settled) return;
    const release = acquireVideoLoadSlot(() => setSlotGranted(true));
    releaseSlotRef.current = release;
    return () => {
      release();
      if (releaseSlotRef.current === release) releaseSlotRef.current = null;
    };
  }, [wantAttach, settled, src]);

  useEffect(() => {
    // Removing src alone leaves the previous resource selected in Chromium.
    if (!attached && ref.current?.currentSrc) ref.current.load();
  }, [attached]);

  const finishLoad = () => {
    setSettled(true);
    setAwaitingMetadata(false);
    releaseSlotRef.current?.();
    releaseSlotRef.current = null;
  };

  return (
    <video ref={ref} src={attached ? src : undefined} muted playsInline preload="metadata"
      className={className} aria-label={alt || undefined} draggable={false}
      onClick={onClick}
      onLoadedMetadata={event => {
        finishLoad();
        onLoadedMetadata?.(event);
      }}
      onError={() => finishLoad()} />
  );
}

export function MediaThumbnail({ src, kind = 'image', alt = '', onLoadedMetadata, hasPlayButton, ...props }: Props) {
  const [failed, setFailed] = useState('');
  const fallback = useContext(ThumbnailFallback) || failed === src;
  // Preserve the hosted/standalone prefix, owner, encoded path and retry query.
  const local = /^\/(?:[^/?#]+\/)*projects\/[^/?#]+\/assets\/file\?/.test(src);
  if (kind === 'video' && /^(?:https:\/\/|blob:)/i.test(src)) {
    return <VideoFrame key={src} src={src} alt={alt} className={props.className} loading={props.loading}
      onClick={props.onClick} onLoadedMetadata={onLoadedMetadata} />;
  }
  const thumbnail = local && !fallback && !/\.svg(?:&|$)/i.test(src);
  const url = thumbnail ? src.replace('/assets/file?', '/assets/thumb?')
    : kind === 'video' ? playPlaceholder : src;
  return (
    <img loading="lazy" decoding="async" {...props} src={url} alt={alt} draggable={false}
      style={url === playPlaceholder && hasPlayButton ? { ...props.style, opacity: 0 } : props.style}
      data-thumbnail={thumbnail ? kind : undefined}
      data-poster-failed={fallback && kind === 'video' || undefined}
      onError={thumbnail ? () => setFailed(src) : props.onError}
    />
  );
}

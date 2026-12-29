import type { ShareMailto } from "@/lib/share-mailto";
import {
  type ShareViewerBridgeSession,
  createShareViewerBridgeSession,
} from "@/lib/share-viewer-bridge-session";
import type {
  ShareBridgeGeometryPayload,
  ShareBridgeLocatePayload,
  ShareBridgePinsPayload,
  ShareBridgeTargetPayload,
  ShareBridgeViewportRect,
} from "@vela/shared";
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import styles from "./ArtifactFrame.module.css";
import { MailtoPrompt } from "./MailtoPrompt";
import { ShareCanvasSkeleton } from "./ShareLoading";

/** Upper bound for the 200ms fade when `transitionend` never arrives. */
const LOADING_FADE_FALLBACK_MS = 250;
const FRAME_SANDBOX =
  "allow-scripts allow-popups allow-popups-to-escape-sandbox";

export interface ArtifactFrameBridge {
  enabled: boolean;
  /** Real host auth epoch, not anything received from the artifact. */
  identityKey: string;
  selecting: boolean;
  pins: ShareBridgePinsPayload["items"];
  pageAnchors?: ShareBridgePinsPayload["items"];
  hasSelection: boolean;
  onUnavailable: () => void;
  onGeometry: (payload: ShareBridgeGeometryPayload) => void;
  /** null means no request; an explicit null anchor revokes an old selection. */
  locate: { request: number; anchor: ShareBridgeLocatePayload | null } | null;
  onReady: () => void;
  onPageVisibility?: (hiddenIds: string[]) => void;
  onCanvasTheme?: (theme: "light" | "dark") => void;
  onCommentShortcut: () => void;
  onRevoke: () => void;
  onTarget: (target: ShareBridgeTargetPayload) => void;
  onPin: (id: string, found: boolean, rect: ShareBridgeViewportRect) => void;
  onLocated: (
    id: string,
    found: boolean,
    rect?: ShareBridgeViewportRect,
  ) => void;
}

export function ArtifactFrame({
  src,
  title,
  className,
  bridge,
  elementRef,
  blocked = false,
  game = false,
  onInteract,
}: {
  src: string;
  title: string;
  className?: string;
  blocked?: boolean;
  game?: boolean;
  bridge?: ArtifactFrameBridge;
  elementRef?: RefObject<HTMLIFrameElement | null>;
  onInteract?: () => void;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  // OPEND-3542: the V0 canvas skeleton covers the frame until its document
  // fires load, then fades out (200ms) and unmounts. The owner keys this
  // component by src, so a new document starts covered again.
  const [loaded, setLoaded] = useState(false);
  const [mailto, setMailto] = useState<ShareMailto | null>(null);
  const [skeletonGone, setSkeletonGone] = useState(false);
  useEffect(() => {
    if (!loaded || skeletonGone) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setSkeletonGone(true);
      return;
    }
    const fallback = setTimeout(
      () => setSkeletonGone(true),
      LOADING_FADE_FALLBACK_MS,
    );
    return () => clearTimeout(fallback);
  }, [loaded, skeletonGone]);
  const current = useRef(bridge);
  const session = useRef<ShareViewerBridgeSession | null>(null);
  const attached = Boolean(bridge);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reset = useRef<() => void>(() => {});
  const scope = JSON.stringify([bridge?.enabled, bridge?.identityKey, src]);
  const previousScope = useRef<string | null>(null);
  const selecting = bridge?.selecting;
  const pins = bridge?.pins;
  const pageAnchors = bridge?.pageAnchors;
  const locate = bridge?.locate;
  useLayoutEffect(() => {
    current.current = bridge;
  });
  useLayoutEffect(() => {
    const frame = ref.current;
    if (!frame || !attached) return;
    let ready = false;
    let loaded = false;
    const channel = createShareViewerBridgeSession({
      source: () => frame.contentWindow,
      send: (data) => frame.contentWindow?.postMessage(data, "*"),
      onReady: () => {
        ready = true;
        if (timer.current) clearTimeout(timer.current);
        const value = current.current;
        if (!value) return;
        channel.mode(value.selecting);
        channel.pins(value.pins);
        if (value.pageAnchors) channel.pageAnchors(value.pageAnchors);
        value.onReady();
      },
      onBusy: () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
      },
      onRevoke: () => {
        setMailto(null);
        current.current?.onRevoke();
      },
      // Freeze the first proposed address until dismissal: an untrusted frame
      // must not swap a recipient beneath the user's confirmation click.
      onMailto: (value) => setMailto((current) => current ?? value),
      onCommentShortcut: () => current.current?.onCommentShortcut(),
      onTarget: (target) => current.current?.onTarget(target),
      onPin: (id, found, rect) => current.current?.onPin(id, found, rect),
      onLocated: (id, found, rect) =>
        current.current?.onLocated(id, found, rect),
      onGeometry: (payload) => current.current?.onGeometry(payload),
      onPageVisibility: (ids) => current.current?.onPageVisibility?.(ids),
      onCanvasTheme: (theme) => current.current?.onCanvasTheme?.(theme),
    });
    session.current = channel;
    const receive = (event: MessageEvent<unknown>) => channel.receive(event);
    const resetCapabilities = () => {
      ready = false;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      // A navigation has no valid peer until its real load. Auth/permissions
      // may reset an already loaded peer, but never start a navigation timer.
      if (loaded) channel.reset(current.current?.enabled ?? false);
    };
    const load = () => {
      loaded = true;
      resetCapabilities();
      timer.current = setTimeout(() => {
        channel.expireHandshake();
        if (!ready) current.current?.onUnavailable();
      }, 5000);
    };
    reset.current = resetCapabilities;
    window.addEventListener("message", receive);
    frame.addEventListener("load", load);
    return () => {
      window.removeEventListener("message", receive);
      frame.removeEventListener("load", load);
      if (timer.current) clearTimeout(timer.current);
      channel.dispose();
      session.current = null;
      previousScope.current = null;
    };
  }, [attached]);
  useLayoutEffect(() => {
    if (previousScope.current === scope) return;
    previousScope.current = scope;
    reset.current();
  }, [scope]);
  useLayoutEffect(() => {
    const items = current.current?.pins;
    if (selecting === undefined || !items) return;
    session.current?.mode(selecting);
    session.current?.pins(items);
  }, [selecting]);
  useLayoutEffect(() => {
    if (pins) session.current?.pins(pins);
  }, [pins]);
  useLayoutEffect(() => {
    if (pageAnchors) session.current?.pageAnchors(pageAnchors);
  }, [pageAnchors]);
  useLayoutEffect(() => {
    if (!bridge?.hasSelection) session.current?.clearSelection();
  }, [bridge?.hasSelection]);
  useLayoutEffect(() => {
    // A list degradation explicitly revokes the old selection. No request
    // must not revoke a new ghost selection just accepted from share:pin.
    if (!locate) return;
    if (!locate.anchor) session.current?.clearSelection();
    else if (!session.current?.locate(locate.anchor))
      current.current?.onLocated(locate.anchor.id, false);
  }, [locate]);
  return (
    <>
      <iframe
        ref={(node) => {
          ref.current = node;
          if (elementRef) elementRef.current = node;
        }}
        src={src}
        title={title}
        className={className}
        inert={blocked}
        tabIndex={blocked ? -1 : undefined}
        sandbox={game ? `${FRAME_SANDBOX} allow-pointer-lock` : FRAME_SANDBOX}
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onPointerEnter={onInteract}
        onMouseEnter={onInteract}
        onPointerDown={onInteract}
      />
      {mailto ? (
        <MailtoPrompt
          key={mailto.url}
          value={mailto}
          onClose={() => setMailto(null)}
        />
      ) : null}
      {skeletonGone ? null : (
        <div
          className={styles.loading}
          data-share-frame-loading=""
          data-loaded={loaded ? "" : undefined}
          aria-hidden="true"
          onTransitionEnd={(event) => {
            if (event.target === event.currentTarget && loaded)
              setSkeletonGone(true);
          }}
        >
          <ShareCanvasSkeleton />
        </div>
      )}
    </>
  );
}

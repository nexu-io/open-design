import { ArtifactFrame } from "@/components/shared-artifact/ArtifactFrame";
import { GameShareBar } from "@/components/shared-artifact/GameShareBar";
import { MobileShareComments } from "@/components/shared-artifact/MobileShareComments";
import { trackUnsentComment } from "@/lib/auth-session-sync";

import { CommentFloatingCard } from "@/components/shared-artifact/CommentFloatingCard";

import { CopyCurrentLink } from "@/components/shared-artifact/CopyCurrentLink";
import { EmptyState } from "@/components/shared-artifact/EmptyState";
import emptyStateStyles from "@/components/shared-artifact/EmptyState.module.css";
import { IconButton } from "@/components/shared-artifact/IconButton";
import { OpenInAppBadge } from "@/components/shared-artifact/OpenInAppBadge";
import { RailNotice } from "@/components/shared-artifact/RailNotice";
import { ResponsiveShareShell } from "@/components/shared-artifact/ResponsiveShareShell";
import {
  ShareCommentsLoading,
  ShareLoading,
} from "@/components/shared-artifact/ShareLoading";
import { ShareModeDock } from "@/components/shared-artifact/ShareModeDock";
import {
  ShareModuleBoundary,
  ShareModuleFailure,
} from "@/components/shared-artifact/ShareModuleBoundary";
import { SharePreviewOverlay } from "@/components/shared-artifact/SharePreviewOverlay";
import { ShareStatusScreen } from "@/components/shared-artifact/ShareStatusScreen";
import {
  type ShareUpdatePhase,
  ShareUpdatePill,
} from "@/components/shared-artifact/ShareUpdatePill";
import {
  COMMENT_AUTHOR_AVATAR_COLORS,
  commentAuthorAvatarColor,
} from "@/components/shared-artifact/comment-author-avatar";
import {
  CommentIcon,
  PanelToggleIcon,
} from "@/components/shared-artifact/icons";
import {
  gamePlayUrl,
  gameRemixPrompt,
  gameShareUrl,
  gameSourceUrl,
} from "@/lib/game-share-remix";
import { useI18n } from "@/lib/i18n-context";
import { applyDocumentTdk, resolveSharedArtifactTdk } from "@/lib/route-tdk";
import {
  type ShareAuthErrorCode,
  invalidateShareAuthSession,
  readShareAuthError,
  shareAuthReturnTo,
  shareAuthStartUrl,
  shareLocationWithoutAuthError,
  useShareAuthSession,
} from "@/lib/share-auth-client";
import { SHARE_BADGE_DESTINATIONS } from "@/lib/share-badge-destinations";
import { shareCommentAuthorLabel } from "@/lib/share-comment-author-label";
import { shareCommentRelativeTimestamp } from "@/lib/share-comment-relative-time";
import { canApplyShareCommentWrite } from "@/lib/share-comment-write-fence";
import {
  type ShareComment,
  type ShareCommentCreateRequest,
  type ShareCommentListResponse,
  parseSharePath,
} from "@/lib/share-contract.gen";
import { createShareMeasurementReporter } from "@/lib/share-measurement-reporter";
import { unresolvedShareMeasurementSlug } from "@/lib/share-measurement-unavailable";
import {
  SharePreviewLifecycle,
  type SharePreviewState,
} from "@/lib/share-preview-lifecycle";
import {
  type ShareStatsReporter,
  createShareStatsReporter,
} from "@/lib/share-stats-reporter";
import type { ShareViewerStopReason } from "@/lib/share-stop-contract.gen";
import { ShareUpdateState } from "@/lib/share-update-state";
import { shareViewerPresentation } from "@/lib/share-viewer-presentation";
import { canLocateShareComment } from "@/lib/shared-artifact-anchor-policy";
import { collapseShareCommentsRail } from "@/lib/shared-artifact-collapse-transition";
import { newestShareCommentsFirst } from "@/lib/shared-artifact-comment-order";
import { shareCommentPinLabel } from "@/lib/shared-artifact-pin-label";
import { visibleSharePins } from "@/lib/shared-artifact-pin-visibility";
import {
  type PublicSnapshot,
  type ShareReadHandle,
  ShareRequestError,
  readLatestShareBundle,
  recoverInitialShareFrame,
  startShareRead,
} from "@/lib/shared-artifact-public";
import {
  type ShareErrorState,
  classifyShareError,
} from "@/lib/shared-artifact-status";
import { successfulCommentPresentation } from "@/lib/shared-artifact-viewer-success";
import { useShareDesktop } from "@/lib/use-share-desktop";
import { useShareUnavailableMeasurement } from "@/lib/use-share-unavailable-measurement";
import { isShareBridgeFallbackRect } from "@vela/shared";
import type {
  ShareBridgeLocatePayload,
  ShareBridgeTargetPayload,
  ShareBridgeViewportRect,
} from "@vela/shared";
import { Button } from "open-design-ui/button";
import {
  Suspense,
  lazy,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLocation, useNavigate } from "@/lib/router-shim";
import "@/components/shared-artifact/tokens.css";
import styles from "./shared-artifact.module.css";

const loadCommentList = () =>
  import("@/components/shared-artifact/CommentList").then((module) => ({
    default: module.CommentList,
  }));
const loadCommentDetail = () =>
  import("@/components/shared-artifact/CommentDetail").then((module) => ({
    default: module.CommentDetail,
  }));
const CommentList = lazy(loadCommentList);
const CommentDetail = lazy(loadCommentDetail);
const ShareCommentSubmission = lazy(() =>
  import("@/components/shared-artifact/ShareCommentSubmission").then(
    (module) => ({ default: module.ShareCommentSubmission }),
  ),
);

/** The element a signed-in viewer picked in the current document. */
type CommentSelection = Pick<
  ShareCommentCreateRequest,
  "filePath" | "elementId" | "selector" | "htmlHint" | "position"
>;

/** A shortcut belongs to the viewer canvas, never an editor or open dialog. */
function isViewerShortcutContextSafe(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    !target.isContentEditable &&
    !target.closest('input, textarea, select, [role="textbox"]') &&
    !document.querySelector(
      'dialog:popover-open, dialog[open], [role="dialog"][aria-modal="true"]',
    )
  );
}
function isViewerCommentShortcut(event: KeyboardEvent): boolean {
  return (
    event.key.toLowerCase() === "c" &&
    !event.repeat &&
    !event.isComposing &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    isViewerShortcutContextSafe(event.target)
  );
}

/**
 * OPEND-3505 (B0): the rail title and its unresolved count are typeset
 * separately (title 12.5/600 ink, count 11.5/500 subtle, 10px apart), while
 * the visible text stays the localized "Comments {count}".
 */
function CommentsTitle({
  template,
  count,
}: {
  template: string;
  count: number;
}) {
  const [before = "", after = ""] = template.split("{count}");
  return (
    <span className={styles.commentsTitle}>
      {before.trimEnd()}{" "}
      <span className={styles.commentsCount} data-share-comments-count="">
        {count}
      </span>
      {after}
    </span>
  );
}

export default function SharedArtifactPage() {
  // Router location already excludes basename. Parse encoded pathname ONCE:
  // params can double-decode %252F and tolerate malformed percent escapes.
  const pathname = useLocation().pathname;
  const pair = parseSharePath(pathname);
  if (!pair) {
    const publicationSlug = unresolvedShareMeasurementSlug(pathname);
    return publicationSlug ? (
      <InvalidSharePage key={pathname} publicationSlug={publicationSlug} />
    ) : (
      <ShareStatusScreen state="E3" />
    );
  }
  const { projectId, slug } = pair;
  return (
    <ShareRead
      key={JSON.stringify([projectId, slug])}
      projectId={projectId}
      slug={slug}
    />
  );
}
function InvalidSharePage({ publicationSlug }: { publicationSlug: string }) {
  const session = useShareAuthSession();
  useShareUnavailableMeasurement({
    publicationSlug,
    state: "E3",
    settled: !session.isPending && !(session.isError && !session.data),
    expectedAuthorKey: session.data?.authenticated
      ? (session.data.user.authorKey ?? undefined)
      : null,
  });
  return <ShareStatusScreen state="E3" />;
}
function ShareRead({ projectId, slug }: { projectId: string; slug: string }) {
  const { t, locale } = useI18n();
  const [updatePhase, setUpdatePhase] = useState<
    "idle" | "available" | "loading" | "success" | "error"
  >("idle");
  const [readEpoch, setReadEpoch] = useState(0);
  const refreshController = useRef<AbortController | null>(null);
  const previewOwner = useRef<SharePreviewLifecycle | null>(null);
  const recoveryWake = useRef<() => void>(() => {});
  const [preview, setPreview] = useState<SharePreviewState>({
    phase: "loading",
    mode: "initial",
  });
  // Keep successful document history across auth/viewport handshake resets.
  const documentEverReady = useRef(false);
  const updateState = useRef<ShareUpdateState | null>(null);
  if (updateState.current === null)
    updateState.current = new ShareUpdateState(setUpdatePhase);
  const readGeneration = useRef(0);
  const pinnedSnapshot = useRef<PublicSnapshot | undefined>(undefined);
  const pinnedComments = useRef<ShareCommentListResponse | undefined>(
    undefined,
  );
  const announcedVersion = useRef(0);
  const shareSession = useShareAuthSession();
  const [fallbackPrincipal] = useState(
    () => `share-session:${crypto.randomUUID()}`,
  );
  // The share page's identity is the `.app` share session only; the console
  // (`.ai`) session is never consulted here. `authorKey` is the pseudonymous
  // key this account's comments carry and partitions retry keys.
  const sessionData = shareSession.data;
  const auth = {
    isLoading: shareSession.isPending,
    isSessionError: shareSession.isError && !sessionData,
    isSessionRetrying: shareSession.isError && shareSession.isFetching,
    isAuthenticated: sessionData?.authenticated === true,
    user: sessionData?.authenticated
      ? {
          // Without an authorKey, a per-page principal still keeps one
          // account's retry keys from another's.
          id: sessionData.user.authorKey ?? fallbackPrincipal,
          name: sessionData.user.name,
          email: null,
        }
      : null,
  };
  const location = useLocation();
  // `kind=game` (OpenMotion game shares) and `comments=off` show the work
  // without the review UI; game shares also get the OpenMotion Remix bar.
  const viewerMode = shareViewerPresentation(location.search);
  const commentsHidden = viewerMode.commentsHidden;
  const navigate = useNavigate();
  const [authError, setAuthError] = useState<
    ShareAuthErrorCode | "unknown" | null
  >(() => readShareAuthError(location.search));
  const desktop = useShareDesktop();
  useEffect(() => {
    if (desktop) return;
    // Mobile hides the reader until the drawer opens. Fetch its small chunks
    // while the work loads, rather than starting a waterfall on the first tap.
    // Keep import failures isolated to the existing module boundary.
    void Promise.allSettled([loadCommentList(), loadCommentDetail()]);
  }, [desktop]);
  const [mobileCommentsOpen, setMobileCommentsOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<PublicSnapshot>();
  useEffect(() => {
    if (!snapshot) return;
    applyDocumentTdk(resolveSharedArtifactTdk(snapshot.name, locale));
  }, [snapshot, locale]);
  const [comments, setComments] = useState<ShareCommentListResponse>();
  const readHandle = useRef<ShareReadHandle | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [commentReadFailed, setCommentReadFailed] = useState(false);
  const [commentRetrying, setCommentRetrying] = useState(false);
  const [retryComments, setRetryComments] = useState<
    (() => void) | undefined
  >();
  const [error, setError] = useState<ShareErrorState>();
  const measurementErrorStatus = useRef<number | undefined>(undefined);
  const [stopReason, setStopReason] =
    useState<ShareViewerStopReason>("unspecified");
  const [attempt, setAttempt] = useState(0);
  const readFailed = useRef(false);
  const [pending, setPending] = useState(false);
  const [retryFailed, setRetryFailed] = useState(false);
  const [open, setOpen] = useState(true);
  const [canvasTheme, setCanvasTheme] = useState<"light" | "dark">("light");
  const [bridgeReady, setBridgeReady] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [cardRect, setCardRect] = useState<ShareBridgeViewportRect | null>(
    null,
  );
  const [commentMode, setCommentMode] = useState(false);
  const [selection, setSelection] = useState<CommentSelection | null>(null);
  const [text, setText] = useState("");
  useEffect(() => trackUnsentComment(Boolean(text.trim())), [text]);
  const [selectedId, setSelectedId] = useState<string>();
  const [hiddenCommentIds, setHiddenCommentIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [locate, setLocate] = useState<{
    request: number;
    anchor: ShareBridgeLocatePayload | null;
  } | null>(null);
  const [missingTarget, setMissingTarget] = useState(false);
  const [continuationFailed, setContinuationFailed] = useState(false);
  const requestId = useRef(0);
  const [generationAdvanced, setGenerationAdvanced] = useState(false);
  const [documentUnavailable, setDocumentUnavailable] = useState(false);
  // A background session revalidation retains the last confirmed identity.
  // Only a changed result (or a genuinely unsettled first load) revokes
  // comment mode, selection, bridge handshake, and in-flight reads.
  const settled = !auth.isLoading && !auth.isSessionError;
  const principal =
    settled && auth.isAuthenticated ? (auth.user?.id ?? null) : null;
  const identityKey = JSON.stringify([settled, principal]);
  const measurement = useRef<ReturnType<
    typeof createShareMeasurementReporter
  > | null>(null);
  const shareStats = useRef<ShareStatsReporter | null>(null);
  useEffect(() => {
    const reporter = createShareStatsReporter({ projectId, slug });
    shareStats.current = reporter;
    return () => {
      reporter.close();
      if (shareStats.current === reporter) shareStats.current = null;
    };
  }, [projectId, slug]);
  useEffect(() => {
    if (snapshot && !error) {
      shareStats.current?.markOpen();
    }
  }, [snapshot, error]);
  useEffect(() => {
    if (error === "E2" || preview.phase === "error" || documentUnavailable) {
      shareStats.current?.markError();
    }
  }, [error, preview.phase, documentUnavailable]);
  const measurementPage = useRef<string | null>(null);
  const measurementAuthor = sessionData?.authenticated
    ? sessionData.user.authorKey
    : null;
  useShareUnavailableMeasurement({
    projectId,
    publicationSlug: slug,
    state: error,
    stopReason,
    httpStatus: measurementErrorStatus.current,
    settled,
    expectedAuthorKey: auth.isAuthenticated
      ? (measurementAuthor ?? undefined)
      : null,
    retryPending: pending,
    pageInstanceId: measurementPage,
  });
  // Fence observations at the same committed identity boundary as business reads.
  useLayoutEffect(() => {
    measurement.current?.close();
    measurement.current = null;
    if (error || !settled || (auth.isAuthenticated && !measurementAuthor))
      return;
    measurementPage.current ??= crypto.randomUUID();
    const reporter = createShareMeasurementReporter({
      projectId,
      publicationSlug: slug,
      pageInstanceId: measurementPage.current,
      expectedAuthorKey: measurementAuthor,
    });
    measurement.current = reporter;
    return () => {
      reporter.close();
      if (measurement.current === reporter) measurement.current = null;
    };
  }, [
    projectId,
    slug,
    settled,
    auth.isAuthenticated,
    measurementAuthor,
    error,
  ]);
  const currentReadIdentity = useRef(identityKey);
  const refreshIdentity = useRef(identityKey);
  useLayoutEffect(() => {
    currentReadIdentity.current = identityKey;
  }, [identityKey]);
  useEffect(() => {
    if (refreshIdentity.current === identityKey) return;
    refreshIdentity.current = identityKey;
    refreshController.current?.abort();
    refreshController.current = null;
    previewOwner.current?.scopeChanged();
    // A cancelled pre-promotion refresh leaves the already displayed document.
    if (
      previewOwner.current?.state.mode === "manual" &&
      !previewOwner.current.state.resourceUrl &&
      pinnedSnapshot.current
    ) {
      previewOwner.current.navigate(pinnedSnapshot.current.resourceUrl);
      previewOwner.current.ready(pinnedSnapshot.current.resourceUrl);
    }
    updateState.current?.cancelled();
  }, [identityKey]);
  const intentKey = `vela.share-comment-mode:${JSON.stringify([projectId, slug])}`;
  useLayoutEffect(() => {
    const returned = (event: PageTransitionEvent) => {
      // BFCache restores the same mounted route, so the anonymous-session
      // effect below does not run again. A history return cancels the old
      // login intent; a fresh OAuth callback must still consume it normally.
      if (!event.persisted) return;
      try {
        sessionStorage.removeItem(intentKey);
      } catch {
        /* Storage may be unavailable; this intent never grants access. */
      }
    };
    window.addEventListener("pageshow", returned);
    return () => window.removeEventListener("pageshow", returned);
  }, [intentKey]);
  const hasAuthErrorParam = readShareAuthError(location.search) !== null;
  useEffect(() => {
    // The error is kept in state; a reload or shared link must not replay it.
    if (hasAuthErrorParam)
      // Router location: already relative to any configured basename.
      navigate(shareLocationWithoutAuthError(location), { replace: true });
  }, [hasAuthErrorParam, navigate, location]);
  const previewBlocked =
    preview.phase !== "ready" &&
    (!snapshot ||
      !documentEverReady.current ||
      preview.resourceUrl === snapshot.resourceUrl);
  const entryAvailable =
    desktop &&
    settled &&
    !!snapshot &&
    !!comments &&
    !unavailable &&
    !error &&
    !previewBlocked &&
    updatePhase !== "loading";
  const commentAvailable =
    entryAvailable &&
    bridgeReady &&
    !generationAdvanced &&
    !documentUnavailable;
  // Only the visible input locks the artifact; pending/error states retain it.
  const composing = desktop && commentMode && !!selection;
  const acceptedTarget = useRef(false);
  useLayoutEffect(() => {
    acceptedTarget.current = commentMode && !!selection;
  }, [commentMode, selection]);
  const exposureIds = useRef(new WeakMap<Element, string>());
  const viewedSnapshotSlug = snapshot?.snapshotSlug;
  useEffect(() => {
    const frame = frameRef.current;
    if (
      !frame ||
      !viewedSnapshotSlug ||
      !bridgeReady ||
      previewBlocked ||
      !settled
    )
      return;
    const observe = () => {
      if (currentReadIdentity.current !== identityKey) return;
      const rect = frame.getBoundingClientRect();
      if (
        document.visibilityState === "visible" &&
        rect.width > 0 &&
        rect.height > 0 &&
        rect.bottom > 0 &&
        rect.right > 0 &&
        rect.top < innerHeight &&
        rect.left < innerWidth
      )
        measurement.current?.viewed(viewedSnapshotSlug);
    };
    const observer =
      typeof IntersectionObserver === "undefined"
        ? undefined
        : new IntersectionObserver(observe);
    observer?.observe(frame);
    document.addEventListener("visibilitychange", observe);
    observe();
    return () => {
      observer?.disconnect();
      document.removeEventListener("visibilitychange", observe);
    };
  }, [viewedSnapshotSlug, bridgeReady, previewBlocked, settled, identityKey]);
  useEffect(() => {
    if (!settled || !bridgeReady || previewBlocked) return;
    const targets: Array<[Element, "built_with_badge" | "new_version_banner"]> =
      [];
    const badge = document.querySelector("[data-share-badge]");
    const banner =
      updatePhase === "available"
        ? document.querySelector('[data-share-update-pill="available"]')
        : null;
    if (badge) targets.push([badge, "built_with_badge"]);
    if (banner) targets.push([banner, "new_version_banner"]);
    const seen = new Set<Element>();
    const observe = () => {
      if (
        document.visibilityState !== "visible" ||
        currentReadIdentity.current !== identityKey
      )
        return;
      for (const [element, target] of targets) {
        const rect = element.getBoundingClientRect();
        if (
          seen.has(element) ||
          rect.width <= 0 ||
          rect.height <= 0 ||
          rect.bottom <= 0 ||
          rect.top >= innerHeight
        )
          continue;
        seen.add(element);
        let exposureId = exposureIds.current.get(element);
        if (!exposureId) {
          exposureId = crypto.randomUUID();
          exposureIds.current.set(element, exposureId);
        }
        measurement.current?.record({
          kind: "surface_view",
          target,
          exposureId,
        });
      }
    };
    const observer =
      typeof IntersectionObserver === "undefined"
        ? undefined
        : new IntersectionObserver(observe);
    for (const [element] of targets) observer?.observe(element);
    const click = (event: MouseEvent) => {
      if (
        !event.isTrusted ||
        currentReadIdentity.current !== identityKey ||
        !(event.target instanceof Element)
      )
        return;
      if (event.target.closest("[data-share-badge] a"))
        measurement.current?.record({
          kind: "ui_click",
          interaction: { target: "built_with_badge", action: "click" },
        });
      else if (event.target.closest("[data-share-update-pill] button"))
        measurement.current?.record({
          kind: "ui_click",
          interaction: { target: "new_version_banner", action: "refresh" },
        });
    };
    document.addEventListener("click", click, true);
    document.addEventListener("visibilitychange", observe);
    observe();
    return () => {
      observer?.disconnect();
      document.removeEventListener("click", click, true);
      document.removeEventListener("visibilitychange", observe);
    };
  }, [settled, bridgeReady, previewBlocked, updatePhase, identityKey]);
  const openComments = useMemo(
    () =>
      comments?.comments.filter(
        (comment) =>
          comment.filePath === snapshot?.filePath &&
          comment.status !== "resolved" &&
          comment.status !== "deleted",
      ) ?? [],
    [comments, snapshot?.filePath],
  );
  const visibleComments = useMemo(
    () =>
      newestShareCommentsFirst(
        openComments.filter((comment) => !hiddenCommentIds.has(comment.id)),
      ),
    [openComments, hiddenCommentIds],
  );
  const pinAnchors = useMemo(
    () =>
      openComments
        .filter(
          ({ anchoredVersion }) =>
            anchoredVersion === undefined ||
            snapshot?.version === undefined ||
            anchoredVersion <= snapshot.version,
        )
        .map((comment) => {
          const { id, elementId, selector, author, position } = comment;
          // Publication age alone does not force a structural anchor into ghost mode.
          // The existing ghost contract treats a valid saved viewport rect as
          // layout only, never as absolute document coordinates or found=true.
          const ghost = !canLocateShareComment(comment, snapshot?.version);
          const colorIndex = COMMENT_AUTHOR_AVATAR_COLORS.indexOf(
            commentAuthorAvatarColor(author.authorKey),
          );
          return {
            id,
            elementId,
            selector,
            ...(ghost
              ? {
                  forceGhost: true,
                  ...(isShareBridgeFallbackRect(position)
                    ? { ghostPosition: position }
                    : {}),
                }
              : {}),
            display: {
              label: shareCommentPinLabel(
                shareCommentAuthorLabel(
                  author,
                  t("share.comment.authorFallback"),
                ),
              ),
              colorIndex,
            },
          };
        }),
    [openComments, snapshot?.version, t],
  );
  // An unavailable anchor cannot prove membership in a hidden current page.
  const pageAnchors = useMemo(
    () => pinAnchors.filter((anchor) => !anchor.forceGhost),
    [pinAnchors],
  );
  const pins = useMemo(() => {
    const byId = new Map(pinAnchors.map((anchor) => [anchor.id, anchor]));
    return visibleComments
      .flatMap((comment) => {
        const anchor = byId.get(comment.id);
        return anchor ? [anchor] : [];
      })
      .slice(0, 200);
  }, [pinAnchors, visibleComments]);
  const detail = visibleComments.find((comment) => comment.id === selectedId);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const focusToggle = useRef(false);
  useEffect(() => {
    if (
      focusToggle.current &&
      toggleRef.current?.getAttribute("aria-expanded") === String(open)
    ) {
      toggleRef.current?.focus();
      focusToggle.current = false;
    }
  }, [open]);
  const toggle = () => {
    focusToggle.current = true;
    setOpen((value) => {
      if (value) {
        const next = collapseShareCommentsRail({
          commentMode,
          selection,
          selectedId,
          locate,
          missingTarget,
          text,
        });
        setCommentMode(next.commentMode);
        setSelection(next.selection);
        setSelectedId(next.selectedId);
        setLocate(next.locate);
        setMissingTarget(next.missingTarget);
        setCardRect(null);
      }
      return !value;
    });
  };
  const viewIdentity = JSON.stringify([identityKey, desktop]);
  const documentIdentity = JSON.stringify([
    viewIdentity,
    snapshot?.resourceUrl,
  ]);
  const previousDocumentIdentity = useRef(documentIdentity);
  useLayoutEffect(() => {
    if (previousDocumentIdentity.current === documentIdentity) return;
    previousDocumentIdentity.current = documentIdentity;
    setGenerationAdvanced(false);
    setDocumentUnavailable(false);
  }, [documentIdentity]);
  const previousIdentity = useRef(viewIdentity);
  useLayoutEffect(() => {
    if (previousIdentity.current === viewIdentity) return;
    previousIdentity.current = viewIdentity;
    setCommentMode(false);
  }, [viewIdentity]);
  useEffect(() => {
    // A settled anonymous return means the sign-in continuation was cancelled.
    // Do not let that stale intent affect a later session for this share.
    if (!settled || principal) return;
    try {
      sessionStorage.removeItem(intentKey);
    } catch {
      /* Storage may be unavailable; this intent never grants access. */
    }
  }, [settled, principal, intentKey]);
  useEffect(() => {
    if (!commentAvailable || !principal || commentsHidden) return;
    try {
      if (sessionStorage.getItem(intentKey) !== "1") return;
      sessionStorage.removeItem(intentKey);
      setOpen(true);
      setCommentMode(true);
    } catch {
      /* A stored mode intent is never authentication or a write. */
    }
  }, [commentAvailable, principal, intentKey, commentsHidden]);
  useEffect(() => {
    if (selectedId && !detail) {
      setSelectedId(undefined);
      setLocate(null);
      setMissingTarget(false);
    }
  }, [selectedId, detail]);
  useLayoutEffect(() => {
    recoveryWake.current = recoverUnreadyFrame;
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: only an explicit retry starts a new preview attempt, not an auth/read reset.
  useLayoutEffect(() => {
    readFailed.current = false;
    const owner = beginPreview("initial");
    return () => owner.dispose();
  }, [attempt]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: readEpoch restarts the read on a promoted refresh bundle (seeded from the pinned refs).
  useLayoutEffect(() => {
    // A session settling after a failed public read must not reuse its disposed
    // preview owner and replace the original terminal error with AbortError/E2.
    if (readFailed.current) return;
    setStopReason("unspecified");
    const ownGeneration = readGeneration.current;
    const current = () => readGeneration.current === ownGeneration;
    const owner = previewOwner.current;
    setCommentRetrying(false);
    const stop = startShareRead(
      { projectId, slug },
      {
        snapshot: (value) => {
          if (!current()) return;
          pinnedSnapshot.current = value;
          announcedVersion.current = value.version ?? 0;
          setSnapshot(value);
          previewOwner.current?.navigate(value.resourceUrl);
          setError(undefined);
          setStopReason("unspecified");
          setPending(false);
        },
        comments: (value, confirmed = true) => {
          if (!current()) return;
          pinnedComments.current = value;
          // The read owner publishes its whole drained cache (plus this
          // viewer's own not-yet-covered comments): resolved and deleted
          // comments disappear, nothing is merged here.
          setComments(value);
          if (confirmed) {
            setUnavailable(false);
            setCommentReadFailed(false);
          }
        },
        commentsRetrying: (retrying) => {
          if (current()) setCommentRetrying(retrying);
        },
        commentsUnavailable: (retry, validated = false) => {
          if (!current()) return;
          setUnavailable(!validated);
          setCommentReadFailed(true);
          setRetryComments(() => retry);
        },
        newVersion: (value) => {
          if (
            !current() ||
            currentReadIdentity.current !== identityKey ||
            value.version <= announcedVersion.current
          )
            return;
          announcedVersion.current = value.version;
          updateState.current?.announced();
          previewOwner.current?.wake();
        },
        reloadRequired: () => {
          if (current()) setGenerationAdvanced(true);
        },
        error: (value) => {
          if (!current()) return;
          readFailed.current = true;
          pinnedSnapshot.current = undefined;
          pinnedComments.current = undefined;
          setSnapshot(undefined);
          setComments(undefined);
          measurementErrorStatus.current =
            value instanceof ShareRequestError ? value.status : undefined;
          setStopReason(
            value instanceof ShareRequestError && value.status === 410
              ? value.reason
              : "unspecified",
          );
          setError(
            classifyShareError(
              value instanceof ShareRequestError ? value.status : undefined,
              value instanceof ShareRequestError ? value.code : undefined,
            ),
          );
          previewOwner.current?.dispose();
          setPending(false);
          setRetryFailed(attempt > 0);
        },
      },
      {
        visible: () => !document.hidden,
        // Only initial metadata belongs to the preview deadline. Once bound,
        // comments and alias polling retain their own read/identity lifetime.
        fetch: (input, init) =>
          pinnedSnapshot.current || !owner
            ? fetch(input, init)
            : owner.fetch(input, init),
        initialSnapshot: pinnedSnapshot.current,
        initialComments: pinnedComments.current,
      },
    );
    readHandle.current = stop;
    return () => {
      if (readHandle.current === stop) readHandle.current = null;
      stop();
    };
  }, [projectId, slug, attempt, identityKey, readEpoch]);
  useEffect(
    () => () => {
      refreshController.current?.abort();
      previewOwner.current?.dispose();
      updateState.current?.dispose();
    },
    [],
  );
  async function refreshForUpdate() {
    if (
      currentReadIdentity.current !== identityKey ||
      !updateState.current?.begin()
    )
      return;
    const owner = beginPreview("manual");
    const controller = new AbortController();
    refreshController.current?.abort();
    refreshController.current = controller;
    try {
      const bundle = await readLatestShareBundle(
        { projectId, slug },
        { signal: controller.signal, fetch: owner.fetch },
      );
      if (
        controller.signal.aborted ||
        owner !== previewOwner.current ||
        owner.state.phase === "error" ||
        refreshController.current !== controller ||
        currentReadIdentity.current !== identityKey
      )
        return;
      if (owner.navigate(bundle.snapshot.resourceUrl)) promoteBundle(bundle);
    } catch (value) {
      if (
        !controller.signal.aborted &&
        refreshController.current === controller &&
        currentReadIdentity.current === identityKey &&
        owner === previewOwner.current
      ) {
        if (
          value instanceof ShareRequestError &&
          [404, 410].includes(value.status)
        ) {
          owner.dispose();
          readHandle.current?.();
          setStopReason(value.status === 410 ? value.reason : "unspecified");
          setError(classifyShareError(value.status, value.code));
        } else owner.fail();
      }
    } finally {
      if (refreshController.current === controller)
        refreshController.current = null;
    }
  }
  function promoteBundle(
    bundle: Awaited<ReturnType<typeof readLatestShareBundle>>,
  ) {
    readGeneration.current += 1;
    pinnedSnapshot.current = bundle.snapshot;
    pinnedComments.current = bundle.comments;
    announcedVersion.current = Math.max(
      announcedVersion.current,
      bundle.snapshot.version ?? 0,
    );
    setBridgeReady(false);
    setSnapshot(bundle.snapshot);
    setComments(bundle.comments);
    setUnavailable(false);
    setCommentReadFailed(false);
    setRetryComments(undefined);
    setReadEpoch((value) => value + 1);
  }
  function beginPreview(mode: "initial" | "manual") {
    previewOwner.current?.dispose();
    const owner = new SharePreviewLifecycle(
      (state) => {
        setPreview(state);
        if (state.phase !== "error") return;
        if (state.mode === "manual") updateState.current?.failed();
        else if (!pinnedSnapshot.current) readHandle.current?.();
        if (!pinnedSnapshot.current) {
          setError("E2");
          setPending(false);
        }
      },
      () => recoveryWake.current(),
      mode,
    );
    previewOwner.current = owner;
    return owner;
  }
  async function recoverUnreadyFrame() {
    const owner = previewOwner.current;
    const pinned = pinnedSnapshot.current;
    if (!owner || !pinned || documentEverReady.current) return;
    const ownIdentity = currentReadIdentity.current;
    const current = () =>
      owner === previewOwner.current &&
      currentReadIdentity.current === ownIdentity &&
      pinnedSnapshot.current?.resourceUrl === pinned.resourceUrl &&
      !documentEverReady.current;
    try {
      await owner.recover(
        (signal) =>
          recoverInitialShareFrame({ projectId, slug }, pinned, signal, {
            fetch: owner.fetch,
            onNewer: () => {
              if (current()) owner.recovering();
            },
          }),
        (bundle) => {
          if (current() && owner.switchTo(bundle.snapshot.resourceUrl))
            promoteBundle(bundle);
        },
      );
    } catch (value) {
      if (
        current() &&
        value instanceof ShareRequestError &&
        [404, 410].includes(value.status)
      ) {
        owner.dispose();
        readHandle.current?.();
        setStopReason(value.status === 410 ? value.reason : "unspecified");
        setError(classifyShareError(value.status, value.code));
      }
      // Transient checks can run again within the same deadline/budget.
    }
  }
  function signIn() {
    measurement.current?.record({
      kind: "ui_click",
      interaction: { target: "share_toolbar", action: "login" },
    });
    setAuthError(null);
    // Nothing typed survives the round trip (D-15): only the intent to come
    // back in comment mode is stored, never a selection or a body.
    setText("");
    let start: string;
    try {
      sessionStorage.setItem(intentKey, "1");
      // Same-origin share-site sign-in; the provider brings the browser back
      // to this exact share URL. Only the comment-mode intent rides along in
      // this tab's sessionStorage, never in the URL.
      start = shareAuthStartUrl(shareAuthReturnTo(window.location));
    } catch {
      setContinuationFailed(true);
      return;
    }
    window.location.assign(start);
  }
  function beginComment() {
    // Selecting the active mode is a no-op: keep its draft and ready bridge.
    if (commentMode || commentsHidden) return;
    measurement.current?.record({
      kind: "ui_click",
      interaction: { target: "share_toolbar", action: "toggle_comment_mode" },
    });
    // OPEND-3509 (AUTH1/V7): a settled signed-out visitor goes straight to
    // sign-in. No probe, no comment mode, no selection and no composer; the
    // stored intent reopens comment mode after a successful return.
    if (settled && !principal) {
      signIn();
      return;
    }
    if (!entryAvailable || generationAdvanced || !snapshot) return;
    setOpen(true);
    if (!bridgeReady) {
      setDocumentUnavailable(true);
      setCommentMode(false);
      setSelection(null);
      return;
    }
    // Mode switching is local: do not block an already loaded document on HEAD.
    // Known limitation: remote publication changes may be discovered after entry;
    // the existing server-side submission checks remain authoritative.
    setDocumentUnavailable(false);
    setSelectedId(undefined);
    setMissingTarget(false);
    setSelection(null);
    setCommentMode(true);
  }
  function beginCommentFromShortcut(
    origin: "host" | "frame" = "host",
  ): boolean {
    // A frame owns its nonce but never host focus: reject forged key hints
    // while the user types elsewhere or has an open host dialog.
    if (
      origin === "frame" &&
      (document.activeElement !== frameRef.current ||
        !isViewerShortcutContextSafe(document.activeElement))
    )
      return false;
    if (
      !desktop ||
      !entryAvailable ||
      !principal ||
      !bridgeReady ||
      generationAdvanced ||
      commentMode
    )
      return false;
    // Neither the host key nor an untrusted frame signal may bypass this gate.
    beginComment();
    return true;
  }
  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if (!isViewerCommentShortcut(event) || !beginCommentFromShortcut())
        return;
      event.preventDefault();
    };
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
  });
  function browseMode() {
    setCommentMode(false);
    setSelection(null);
  }
  function dismissComposer() {
    setSelection(null);
    setText("");
  }
  function selected(target: ShareBridgeTargetPayload) {
    shareStats.current?.markInteraction();
    if (
      !snapshot ||
      !commentAvailable ||
      !commentMode ||
      acceptedTarget.current
    )
      return;
    // Fence queued proposals synchronously before React mounts the shield.
    acceptedTarget.current = true;
    measurement.current?.record({
      kind: "ui_click",
      interaction: { target: "comment_composer", action: "select_element" },
    });
    // No filePath, project identity, body or credentials comes from the frame.
    setCardRect(target.rect);
    setSelection({
      filePath: snapshot.filePath,
      elementId: target.elementId,
      selector: target.selector,
      htmlHint: target.htmlHint,
      position: target.rect,
    });
    setSelectedId(undefined);
    setMissingTarget(false);
    setOpen(true);
  }
  function selectComment(id: string, fromPin = false) {
    const comment = visibleComments.find((item) => item.id === id);
    if ((desktop && !bridgeReady) || generationAdvanced || !comment) return;
    if (!desktop) setMobileCommentsOpen(true);
    setCommentMode(false);
    setSelection(null);
    setOpen(true);
    setSelectedId(id);
    const canLocate = canLocateShareComment(comment, snapshot?.version);
    setMissingTarget(!canLocate);
    if (!canLocate) {
      // A list click must revoke any old locate/geometry. A pin click already
      // selected this ghost in the session and must retain its live geometry.
      setLocate(
        fromPin ? null : { request: ++requestId.current, anchor: null },
      );
      setCardRect(null);
      return;
    }
    setLocate({
      request: ++requestId.current,
      anchor: { id, elementId: comment.elementId, selector: comment.selector },
    });
  }
  function created(comment: ShareComment) {
    // Shown at once, then a pull: the cursor only ever moves by a drained
    // server round, so a POST never skips other viewers' writes.
    readHandle.current?.refresh(comment);
    const next = successfulCommentPresentation();
    setSelection(next.selection);
    setCommentMode(next.commentMode);
    setSelectedId(next.selectedId);
    setLocate(next.locate);
    setOpen(true);
    setMissingTarget(next.missingTarget);
  }
  function presentation(comment: ShareComment) {
    return {
      id: comment.id,
      name: shareCommentAuthorLabel(
        comment.author,
        t("share.comment.authorFallback"),
      ),
      // Display seed only: the avatar color must not become an identity read.
      seed: comment.author.authorKey,
      text: comment.note,
      timestamp: shareCommentRelativeTimestamp(
        comment.createdAt,
        Date.now(),
        t,
        () => new Date(comment.createdAt).toLocaleString(locale),
        locale,
      ),
      dateTime: new Date(comment.createdAt).toISOString(),
      locationNotice:
        comment.anchoredVersion !== undefined &&
        snapshot?.version !== undefined &&
        comment.anchoredVersion !== snapshot.version
          ? t("share.comment.basedOnVersion").replace(
              "{version}",
              String(comment.anchoredVersion),
            )
          : undefined,
    };
  }
  if (error)
    return error === "E2" ? (
      <ShareStatusScreen
        state="E2"
        retryPending={pending}
        retryFailed={retryFailed}
        onReload={() => {
          pinnedSnapshot.current = undefined;
          pinnedComments.current = undefined;
          documentEverReady.current = false;
          readGeneration.current += 1;
          announcedVersion.current = 0;
          setSnapshot(undefined);
          setComments(undefined);
          setPending(true);
          setAttempt((value) => value + 1);
        }}
      />
    ) : error === "E1" ? (
      <ShareStatusScreen state="E1" reason={stopReason} />
    ) : (
      <ShareStatusScreen state="E3" />
    );
  if (!snapshot) return <ShareLoading />;
  let frameSrc = snapshot.resourceUrl;
  if (viewerMode.game) {
    const gameDocument = new URL(frameSrc, window.location.href);
    gameDocument.searchParams.set("kind", "game");
    frameSrc = gameDocument.href;
  }
  // Module recovery consumes only already-authorized host facts, never iframe HTML.
  const commentModuleFallback = (
    <ShareModuleFailure>
      <h2>{snapshot.name || t("share.page.title")}</h2>
      <ul>
        {visibleComments.map((comment) => {
          const item = presentation(comment);
          return (
            <li key={item.id}>
              <p>
                {item.name} ·{" "}
                <time dateTime={item.dateTime}>{item.timestamp}</time>
              </p>
              <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                {item.text}
              </pre>
            </li>
          );
        })}
      </ul>
    </ShareModuleFailure>
  );
  const controls = (
    <section className={styles.comments}>
      {desktop ? (
        <header className={styles.commentsHeader}>
          {comments && (!commentReadFailed || visibleComments.length > 0) ? (
            <p>
              <CommentIcon />
              <CommentsTitle
                template={t("share.page.commentsCount")}
                count={visibleComments.length}
              />
            </p>
          ) : null}
          <div className={styles.headerControls}>
            <CopyCurrentLink iconClassName={styles.iconControl} />
            <IconButton
              ref={toggleRef}
              className={styles.iconControl}
              disabled={
                !comments || (unavailable && visibleComments.length === 0)
              }
              onClick={toggle}
              aria-expanded={open}
              aria-label={t("share.page.collapseComments")}
            >
              <PanelToggleIcon />
            </IconButton>
          </div>
        </header>
      ) : null}
      {generationAdvanced ? (
        <RailNotice
          tone="alert"
          data-share-generation-advanced=""
          text={t("share.update.reloadRequired")}
          action={{
            label: t("share.update.refresh"),
            onClick: () => window.location.reload(),
          }}
        />
      ) : documentUnavailable ? (
        <RailNotice
          tone="alert"
          text={t("share.comment.viewerUnavailable")}
          action={{
            label: t("share.update.refresh"),
            onClick: () => window.location.reload(),
          }}
        />
      ) : null}
      {continuationFailed ? (
        <RailNotice tone="alert" text={t("share.comment.continuationFailed")} />
      ) : null}
      {authError && !principal ? (
        <RailNotice
          tone="alert"
          data-share-auth-error={authError}
          text={t(
            authError === "access_denied"
              ? "share.auth.error.cancelled"
              : authError === "account_unavailable"
                ? "share.auth.error.accountUnavailable"
                : "share.auth.error.failed",
          )}
          action={{
            label: t("share.auth.retry"),
            onClick: signIn,
            dataAttributes: { "data-share-auth-retry": "" },
          }}
          secondaryAction={{
            label: t("share.auth.dismiss"),
            onClick: () => setAuthError(null),
          }}
        />
      ) : null}
      {auth.isSessionError ? (
        <RailNotice
          tone="alert"
          text={t("share.auth.sessionUnavailable")}
          action={{
            label: t("share.auth.retry"),
            onClick: () => void shareSession.refetch(),
          }}
        />
      ) : null}
      {commentReadFailed && visibleComments.length > 0 ? (
        <RailNotice
          tone="alert"
          text={t("share.comment.loadFailed")}
          action={{
            label: t(
              commentRetrying ? "common.loading" : "share.comment.retry",
            ),
            disabled: commentRetrying,
            dataAttributes: { "data-share-comment-retry": "true" },
            onClick: () => retryComments?.(),
          }}
        />
      ) : null}
      {commentReadFailed && visibleComments.length === 0 ? (
        <EmptyState
          as="output"
          variant="failed"
          title={t("share.comment.loadFailed")}
          description={t("share.comment.loadFailedDescription")}
          action={
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={commentRetrying}
              data-share-comment-retry="true"
              aria-busy={commentRetrying}
              onClick={() => retryComments?.()}
            >
              {t(commentRetrying ? "common.loading" : "share.update.refresh")}
            </Button>
          }
        />
      ) : comments ? (
        <>
          {open || !desktop ? (
            visibleComments.length ? (
              <CommentList
                comments={visibleComments.map(presentation)}
                selectedId={selectedId}
                onSelect={selectComment}
              />
            ) : (
              <EmptyState
                variant="comments"
                icon={<CommentIcon className={emptyStateStyles.icon} />}
                title={t("share.page.emptyComments")}
                description={
                  desktop ? t("share.page.emptyCommentsDescription") : undefined
                }
              />
            )
          ) : null}
        </>
      ) : (
        <ShareCommentsLoading />
      )}
    </section>
  );
  // Board C3/C7: composer and detail render in the canvas-anchored floating
  // card, not the sidebar. Mutually exclusive by construction — selecting a
  // canvas element clears selectedId, and opening a list item clears
  // commentMode/selection (see selected()/selectComment() above).
  const submissionGeneration = readGeneration.current;
  const submissionSnapshot = snapshot;
  const submissionFence = {
    generation: submissionGeneration,
    snapshotSlug: submissionSnapshot.snapshotSlug,
    filePath: submissionSnapshot.filePath,
  };
  const submissionIdentity = JSON.stringify([
    submissionGeneration,
    submissionSnapshot.snapshotSlug,
    submissionSnapshot.filePath,
    submissionSnapshot.version,
  ]);
  const isCurrentSubmission = () =>
    canApplyShareCommentWrite(
      submissionFence,
      readGeneration.current,
      pinnedSnapshot.current,
    );
  const isSnapshotCurrent = (identity: string) =>
    identity === submissionIdentity &&
    isCurrentSubmission() &&
    updateState.current?.phase !== "loading" &&
    !previewBlocked;
  const floatingCard =
    commentMode && selection ? (
      <CommentFloatingCard
        onClose={dismissComposer}
        dismissOnOutside
        anchor={cardRect}
        frame={frameRef.current}
      >
        <ShareCommentSubmission
          pair={{ projectId, slug }}
          selection={selection}
          publishedAt={snapshot.publishedAt}
          expectedVersion={snapshot.version}
          snapshotIdentity={submissionIdentity}
          isSnapshotCurrent={isSnapshotCurrent}
          text={text}
          onTextChange={setText}
          auth={auth}
          onSignIn={signIn}
          onSessionRejected={() => {
            invalidateShareAuthSession();
          }}
          onMeasurementResult={(commentRequestId, result) => {
            measurement.current?.record({
              kind: "comment_result",
              commentRequestId,
              result,
            });
          }}
          onCreated={(comment) => {
            if (!isCurrentSubmission()) return;
            created(comment);
          }}
          onTerminal={(status, reason, code) => {
            if (
              readGeneration.current !== submissionGeneration ||
              pinnedSnapshot.current?.snapshotSlug !==
                submissionSnapshot.snapshotSlug ||
              pinnedSnapshot.current?.filePath !== submissionSnapshot.filePath
            )
              return;
            setStopReason(status === 410 ? reason : "unspecified");
            setError(classifyShareError(status, code));
          }}
        />
      </CommentFloatingCard>
    ) : detail ? (
      <CommentFloatingCard
        anchor={cardRect}
        frame={frameRef.current}
        onClose={() => {
          setSelectedId(undefined);
          setLocate(null);
          setMissingTarget(false);
        }}
      >
        <section aria-label={t("share.comment.details")}>
          <CommentDetail {...presentation(detail)} />
        </section>
      </CommentFloatingCard>
    ) : null;
  return (
    <main className={styles.page} data-share-comment-ready={bridgeReady}>
      <ResponsiveShareShell
        mobileControls={
          commentsHidden ? null : (
            <MobileShareComments
              open={mobileCommentsOpen}
              count={
                comments && !commentReadFailed
                  ? visibleComments.length
                  : undefined
              }
              detail={!!detail}
              onOpen={() => {
                setSelectedId(undefined);
                setLocate(null);
                setMissingTarget(false);
                setMobileCommentsOpen(true);
              }}
              onClose={() => {
                setMobileCommentsOpen(false);
                setSelectedId(undefined);
                setLocate(null);
                setMissingTarget(false);
              }}
            >
              <ShareModuleBoundary
                key={submissionIdentity}
                fallback={commentModuleFallback}
              >
                <Suspense fallback={<ShareCommentsLoading />}>
                  {detail ? (
                    <CommentDetail {...presentation(detail)} />
                  ) : (
                    controls
                  )}
                </Suspense>
              </ShareModuleBoundary>
            </MobileShareComments>
          )
        }
        sidebarOpen={open && !commentsHidden}
        artifactLocked={composing}
        previewOverlay={
          previewBlocked ? (
            <SharePreviewOverlay
              state={preview}
              onRetry={() => void refreshForUpdate()}
            />
          ) : null
        }
        desktopFloatingCard={
          floatingCard && !commentsHidden ? (
            <ShareModuleBoundary
              key={submissionIdentity}
              fallback={commentModuleFallback}
            >
              <Suspense fallback={<ShareCommentsLoading />}>
                {floatingCard}
              </Suspense>
            </ShareModuleBoundary>
          ) : null
        }
        desktopFloatingControls={
          viewerMode.game ? null : (
            <div
              className={styles.floatingControls}
              data-share-floating-controls=""
              data-canvas-theme={canvasTheme}
            >
              <CopyCurrentLink iconClassName={styles.iconControl} floating />
              {commentsHidden ? null : (
                <IconButton
                  ref={toggleRef}
                  className={styles.iconControl}
                  onClick={toggle}
                  aria-expanded={open}
                  aria-label={t("share.page.expandComments")}
                >
                  <PanelToggleIcon />
                </IconButton>
              )}
            </div>
          )
        }
        canvasUpdate={
          updatePhase !== "idle" ? (
            <ShareUpdatePill
              phase={updatePhase as ShareUpdatePhase}
              onRefresh={refreshForUpdate}
            />
          ) : null
        }
        desktopDock={
          commentsHidden ? null : (
            <ShareModeDock
              commentMode={commentMode}
              commentDisabled={!entryAvailable || generationAdvanced}
              commentHint={
                !principal ? t("share.comment.hoverSignIn") : undefined
              }
              onBrowse={browseMode}
              onComment={beginComment}
            />
          )
        }
        desktopControls={
          <ShareModuleBoundary
            key={submissionIdentity}
            fallback={commentModuleFallback}
          >
            <Suspense fallback={<ShareCommentsLoading />}>{controls}</Suspense>
          </ShareModuleBoundary>
        }
        desktopOverlay={
          viewerMode.game ? null : (
            <OpenInAppBadge {...SHARE_BADGE_DESTINATIONS} />
          )
        }
        canvasFooter={
          viewerMode.game ? (
            <GameShareBar
              defaultCollapsed={!desktop}
              title={snapshot.name}
              shareUrl={() => gamePlayUrl(window.location.href)}
              buildPrompt={() =>
                gameRemixPrompt({
                  title: snapshot.name,
                  shareUrl: gameShareUrl(window.location.href),
                  sourceUrl: gameSourceUrl(
                    snapshot.resourceUrl,
                    window.location.href,
                  ),
                  locale,
                })
              }
            />
          ) : null
        }
      >
        <ArtifactFrame
          elementRef={frameRef}
          key={JSON.stringify([readGeneration.current, frameSrc])}
          className={styles.frame}
          title={t("share.page.userContent")}
          src={frameSrc}
          game={viewerMode.game}
          blocked={previewBlocked}
          onInteract={() => shareStats.current?.markInteraction()}
          bridge={{
            enabled: !!comments && !unavailable && !generationAdvanced,
            identityKey,
            selecting: desktop && commentMode,
            hasSelection: !!selection || !!selectedId,
            onUnavailable: () => {
              setDocumentUnavailable(true);
              setCommentMode(false);
              setCardRect(null);
              void recoverUnreadyFrame();
            },
            onPageVisibility: (ids) => {
              setHiddenCommentIds(new Set(ids));
              if (selectedId && ids.includes(selectedId)) {
                setSelectedId(undefined);
                setLocate(null);
                setCardRect(null);
                setMissingTarget(false);
              }
            },
            onGeometry: (payload) => {
              if (payload.kind === "target") {
                if (!payload.found) {
                  setSelection(null);
                  setCardRect(null);
                } else if (!acceptedTarget.current) setCardRect(payload.rect);
              } else if (payload.id === selectedId) {
                setCardRect(payload.rect);
                setMissingTarget(!payload.found);
              }
            },
            pageAnchors,
            pins: visibleSharePins(
              commentsHidden ? [] : pins,
              !desktop || open,
              desktop && commentMode,
            ),
            locate,
            onCommentShortcut: () => {
              shareStats.current?.markInteraction();
              beginCommentFromShortcut("frame");
            },
            onReady: () => {
              documentEverReady.current = true;
              const owner = previewOwner.current;
              if (owner?.ready(snapshot.resourceUrl)) {
                const hasNewerAnnouncement =
                  announcedVersion.current > (snapshot.version ?? 0);
                if (owner.state.mode === "manual" && !hasNewerAnnouncement)
                  updateState.current?.succeeded();
                else updateState.current?.recovered(hasNewerAnnouncement);
              }
              setBridgeReady(true);
              setDocumentUnavailable(false);
            },
            onCanvasTheme: setCanvasTheme,
            onRevoke: () => {
              setCanvasTheme("light");
              setCommentMode(false);
              setBridgeReady(false);
              setHiddenCommentIds(new Set());
              setCardRect(null);
              setSelection(null);
              setSelectedId(undefined);
              setLocate(null);
              setMissingTarget(false);
            },
            onTarget: selected,
            onPin: (id, found, rect) => {
              shareStats.current?.markInteraction();
              if (acceptedTarget.current) return;
              selectComment(id, true);
              setCardRect(rect);
              setMissingTarget(!found);
            },
            onLocated: (id, found, rect) => {
              if (id === selectedId) {
                setMissingTarget(!found);
                setCardRect(rect ?? null);
              }
            },
          }}
        />
      </ResponsiveShareShell>
    </main>
  );
}

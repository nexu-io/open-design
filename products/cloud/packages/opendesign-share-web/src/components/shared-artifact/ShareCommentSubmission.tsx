import type { useAuth } from "@/components/auth/auth-provider";
import { useI18n } from "@/lib/i18n-context";
import { hasShareCommentContent } from "@/lib/share-comment-content";
import type {
  ShareComment,
  ShareCommentCreateRequest,
  ShareUrlParts,
} from "@/lib/share-contract.gen";
import type { ShareViewerStopReason } from "@/lib/share-stop-contract.gen";
import {
  ShareRequestError,
  submitShareComment,
} from "@/lib/shared-artifact-public";
import type { SharePageFact } from "@vela/shared";
import { useLayoutEffect, useRef, useState } from "react";
import { CommentComposer, type CommentComposerError } from "./CommentComposer";

type Selection = Pick<
  ShareCommentCreateRequest,
  "filePath" | "elementId" | "selector" | "htmlHint"
>;
export interface ShareCommentSubmissionProps {
  /** Trusted host inputs, never raw iframe messages. Pair must have passed binding read. */
  pair: ShareUrlParts;
  selection: Selection | null;
  /** Explicit refresh identity, not a polling/discovery mechanism. */
  publishedAt?: number;
  expectedVersion?: number;
  beforeSubmit?: () => boolean;
  /** Stable host-owned identity for the exact pinned file version. */
  snapshotIdentity: string;
  isSnapshotCurrent: (identity: string) => boolean;
  text: string;
  onTextChange: (text: string) => void;
  /** Pass the existing useAuth owner, including its stable session user.id (not name/email).
   * Missing identity, loading, failed resolution or revalidation forbids writes.
   * A committed unresolved/account transition fences requests but retains same-user retries.
   */
  auth: Pick<
    ReturnType<typeof useAuth>,
    "isAuthenticated" | "isLoading" | "isSessionError" | "isSessionRetrying"
  > & {
    user: Pick<
      NonNullable<ReturnType<typeof useAuth>["user"]>,
      "id" | "name" | "email"
    > | null;
  };
  /** Host sign-in continuation owner; this component never stores a session or a draft. */
  onSignIn: () => void;
  /** The server no longer accepts the share session (401); the host re-reads it. */
  onSessionRejected?: () => void;
  onCreated: (comment: ShareComment) => void;
  /** Silent observer of the actual idempotency key/result; never owns submission. */
  onMeasurementResult?: (
    requestId: string,
    result: Extract<SharePageFact, { kind: "comment_result" }>["result"],
  ) => void;
  /** Host replaces the whole share page with the canonical terminal screen. */
  onTerminal: (
    status: 404 | 410,
    reason: ShareViewerStopReason,
    code?: string,
  ) => void;
}

/** Submission prerequisite only: the route cannot mount this until its selection bridge is secure. */
export function ShareCommentSubmission(props: ShareCommentSubmissionProps) {
  const { pair, selection, publishedAt } = props;
  const scope = JSON.stringify([
    pair.projectId,
    pair.slug,
    publishedAt,
    props.snapshotIdentity,
    selection?.filePath,
    selection?.elementId,
    selection?.selector,
    selection?.htmlHint,
  ]);
  return <SubmissionScope key={scope} {...props} />;
}

function SubmissionScope(props: ShareCommentSubmissionProps) {
  const { t } = useI18n();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<CommentComposerError | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  // Never rendered locally (vela-1): a 404/410 hands off to the host via
  // onTerminal, which replaces the whole page with the full-page
  // ShareStatusScreen. Rendering that here too used to show it INSIDE the
  // 320px floating composer card for the one render before the host's own
  // state caught up (or forever, if the host's identity guard happened to
  // no-op). A ref is enough to fence out a second send attempt.
  const terminal = useRef(false);
  const active = useRef<AbortController | null>(null);
  const navigating = useRef(false);
  const [, returnedFromCache] = useState(0);
  useLayoutEffect(() => {
    const returned = (event: PageTransitionEvent) => {
      if (!event.persisted || !navigating.current) return;
      navigating.current = false;
      returnedFromCache((epoch) => epoch + 1);
    };
    window.addEventListener("pageshow", returned);
    return () => window.removeEventListener("pageshow", returned);
  }, []);
  // This component's React key already binds the exact pair/selection/refresh scope.
  // Keep separate retry records through re-authentication, never through draft edits.
  const attempts = useRef(new Map<string, { note: string; key: string }>());
  const principal =
    props.auth.isAuthenticated &&
    !props.auth.isLoading &&
    !props.auth.isSessionError &&
    !props.auth.isSessionRetrying
      ? props.auth.user?.id || null
      : null;
  const signedOut =
    !props.auth.isLoading &&
    !props.auth.isSessionError &&
    !props.auth.isSessionRetrying &&
    !principal;
  const latest = useRef(props);
  useLayoutEffect(() => {
    // A changed draft is a new attempt even if changed back before the next send.
    if (latest.current.text !== props.text) attempts.current.clear();
    latest.current = props;
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: principal changes define the authorization lifetime and must run cleanup.
  useLayoutEffect(() => {
    setPending(false);
    setError(null);
    setNeedsLogin(false);
    return () => {
      // Abort is also the local authorization epoch fence, even for transports
      // that resolve after abort. Never let an old completion use new callbacks.
      active.current?.abort();
      active.current = null;
    };
  }, [principal]);

  // OPEND-3509: nothing typed is stored or carried through sign-in (D-15).
  function signIn() {
    if (navigating.current || !props.selection) return;
    navigating.current = true;
    try {
      props.onSignIn();
    } catch {
      navigating.current = false;
      setError("sendFailed");
    }
  }

  async function send() {
    const expectedVersion = props.expectedVersion;
    const sendIdentity = props.snapshotIdentity;
    const sendText = props.text;
    const isCurrentSend = () =>
      latest.current.snapshotIdentity === sendIdentity &&
      latest.current.isSnapshotCurrent(sendIdentity);
    if (
      active.current ||
      terminal.current ||
      error === "stalePublication" ||
      !props.selection ||
      typeof expectedVersion !== "number" ||
      !Number.isSafeInteger(expectedVersion) ||
      expectedVersion < 1 ||
      props.auth.isLoading ||
      !props.text.trim()
    )
      return;
    if (!principal || needsLogin) {
      setNeedsLogin(true);
      return;
    }
    if (props.beforeSubmit && !props.beforeSubmit()) return;
    const controller = new AbortController();
    active.current = controller; // synchronous duplicate-submit lock
    setPending(true);
    setError(null);
    let observedRequestId: string | undefined;
    const observe = (
      result: Extract<SharePageFact, { kind: "comment_result" }>["result"],
    ) => {
      if (!observedRequestId) return;
      try {
        latest.current.onMeasurementResult?.(observedRequestId, result);
      } catch {
        /* Measurement never changes submission. */
      }
    };
    try {
      const retry = attempts.current.get(principal) ?? {
        note: props.text,
        key: crypto.randomUUID(),
      };
      attempts.current.set(principal, retry);
      observedRequestId = retry.key;
      const comment = await submitShareComment(
        props.pair,
        {
          ...props.selection,
          note: props.text,
          idempotencyKey: retry.key,
          expectedVersion,
          expectedAuthorKey: principal,
        },
        controller.signal,
      );
      if (controller.signal.aborted || !isCurrentSend()) return;
      if (
        attempts.current.get(principal) === retry &&
        latest.current.text === sendText
      )
        latest.current.onTextChange("");
      attempts.current.delete(principal);
      observe({ status: "success", commentId: comment.id });
      latest.current.onCreated(comment);
    } catch (failure) {
      if (controller.signal.aborted || !isCurrentSend()) return;
      observe({
        status: "failure",
        errorCode:
          failure instanceof ShareRequestError
            ? failure.status === 401
              ? "unauthenticated"
              : failure.status === 410
                ? "stopped"
                : failure.status === 409
                  ? "stale_version"
                  : failure.status === 429
                    ? "rate_limited"
                    : "rejected"
            : "network_error",
      });
      if (failure instanceof ShareRequestError) {
        if (
          failure.status === 404 ||
          (failure.status === 410 && failure.code === "SHARE_STOPPED")
        ) {
          terminal.current = true;
          attempts.current.clear();
          latest.current.onTextChange("");
          latest.current.onTerminal(
            failure.status,
            failure.reason,
            failure.code,
          );
          return;
        }
        if (failure.status === 401 || failure.code === "ACCOUNT_CHANGED") {
          // OPEND-3509: an expired session asks to sign in again; what was
          // typed is not kept (D-15), here or across the sign-in round trip.
          attempts.current.clear();
          latest.current.onTextChange("");
          setNeedsLogin(true);
          latest.current.onSessionRejected?.();
          return;
        }
        if (failure.status === 409 && failure.code === "STALE_PUBLICATION") {
          setError("stalePublication");
          return;
        }
        setError(
          failure.status === 429 || failure.code === "RATE_LIMITED"
            ? "rateLimited"
            : failure.code === "PAYLOAD_TOO_LARGE"
              ? "bodyTooLarge"
              : failure.status === 403 && failure.code === "CSRF_DENIED"
                ? "forbiddenOrigin"
                : failure.status === 503 &&
                    failure.code === "AUTH_TEMPORARILY_UNAVAILABLE"
                  ? "authUnavailable"
                  : "sendFailed",
        );
      } else setError("sendFailed");
    } finally {
      if (!controller.signal.aborted && isCurrentSend()) {
        active.current = null;
        setPending(false);
      }
    }
  }

  // #17/LOGIN: neither auth resolution, reload, pageshow nor legacy stored
  // drafts may initiate a POST. Only an explicit composer send calls send().

  return (
    <CommentComposer
      hasSelectedElement={props.selection !== null}
      text={props.text}
      pending={pending}
      error={error}
      onTextChange={props.onTextChange}
      onSend={() => {
        void send();
      }}
      onReload={() => {
        if (
          hasShareCommentContent(props.text) &&
          !window.confirm(t("share.update.discardDraft"))
        )
          return;
        window.location.reload();
      }}
      authPresentation={
        // Signed out or session expired: ask to sign in again.
        needsLogin || (signedOut && !pending)
          ? { state: "needs-login", onSignIn: signIn }
          : undefined
      }
    />
  );
}

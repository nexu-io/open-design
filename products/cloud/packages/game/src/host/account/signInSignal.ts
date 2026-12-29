// A redirect stays cancellable until navigation, even after requestSignIn resolves.
export function linkSignInSignal(parent: AbortSignal, attempt: AbortSignal) {
  const controller = new AbortController();
  const cancelParent = () => controller.abort(parent.reason);
  const cancelAttempt = () => controller.abort(attempt.reason);
  function cleanup() {
    controller.signal.removeEventListener('abort', cleanup);
    parent.removeEventListener('abort', cancelParent);
    attempt.removeEventListener('abort', cancelAttempt);
  }
  if (parent.aborted) cancelParent();
  else if (attempt.aborted) cancelAttempt();
  else {
    parent.addEventListener('abort', cancelParent, { once: true });
    attempt.addEventListener('abort', cancelAttempt, { once: true });
    controller.signal.addEventListener('abort', cleanup, { once: true });
  }
  return { signal: controller.signal, cleanup };
}

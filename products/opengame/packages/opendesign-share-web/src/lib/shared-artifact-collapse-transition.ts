export function collapseShareCommentsRail<T>(state: {
  commentMode: boolean;
  selection: T | null;
  selectedId: string | undefined;
  locate: unknown;
  missingTarget: boolean;
  text: string;
}) {
  return {
    ...state,
    commentMode: false,
    selection: null,
    selectedId: undefined,
    locate: null,
    missingTarget: false,
  };
}

export function shareCommentProbeMayApply(
  signal: AbortSignal,
  identityMatches: boolean,
) {
  return !signal.aborted && identityMatches;
}

/** The post-commit viewer state: remain in comment mode and show the normal list. */
export function successfulCommentPresentation() {
  return {
    commentMode: true,
    selection: null,
    selectedId: undefined,
    locate: null,
    missingTarget: false,
  } as const;
}

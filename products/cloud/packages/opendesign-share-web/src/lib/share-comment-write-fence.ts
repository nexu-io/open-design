import type { PublicSnapshot } from "./shared-artifact-public";

export type ShareCommentWriteFence = {
  generation: number;
  snapshotSlug: string | undefined;
  filePath: string;
};

/** Rejects comment POST completions owned by a replaced viewer snapshot. */
export function canApplyShareCommentWrite(
  fence: ShareCommentWriteFence,
  currentGeneration: number,
  currentSnapshot: PublicSnapshot | undefined,
): boolean {
  return (
    fence.generation === currentGeneration &&
    fence.snapshotSlug === currentSnapshot?.snapshotSlug &&
    fence.filePath === currentSnapshot?.filePath
  );
}

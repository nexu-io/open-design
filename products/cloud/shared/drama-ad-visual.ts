import type { WorkflowAppRunInput } from './workflow-apps.ts';

export type VisualTarget = NonNullable<WorkflowAppRunInput['visualReferenceTargets']>[number];

// Return the original 1-based numbers even when the two orders use disjoint photos.
// Older runs used all references for the cast and the director's subset for the set.
export function visualSourceIndices(
  input: Pick<WorkflowAppRunInput, 'visualReferences' | 'visualReferenceTargets'>,
  target: VisualTarget, legacySceneIndices: readonly number[] = [],
): number[] {
  return (input.visualReferences ?? []).flatMap((_, i) => {
    const include = input.visualReferenceTargets ? input.visualReferenceTargets[i] === target
      : target === 'turnaround' || legacySceneIndices.includes(i + 1);
    return include ? [i + 1] : [];
  });
}

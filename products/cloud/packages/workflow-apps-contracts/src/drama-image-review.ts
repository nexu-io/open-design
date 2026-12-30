import type { WorkflowAppStepStatus } from './types.ts';

export type DramaImageEditMode = 'adjust' | 'regenerate' | 'reference';

interface DramaImageDirection {
  /** A full redraw brief survives incremental edits. Restore it with the selected asset. */
  readonly redrawRequirements?: string;
  /** Only standalone visual instructions can be reused outside the photo order. */
  readonly videoDirection?: string;
}

export interface WorkflowAppTurnaroundVersion extends DramaImageDirection {
  readonly version: number;
  readonly prompt: string;
  readonly note?: string;
  readonly mediaJobId?: string;
  readonly assetId?: string;
  readonly versionId?: string;
  readonly url?: string;
  readonly createdAt: string;
}

export type DramaReviewReference = { readonly assetId: string; readonly versionId: string };
export type DramaReviewVersions = { readonly turnaround: number; readonly scene?: number };
export type DramaReviewImageEdit = {
  readonly target: 'turnaround' | 'scene';
  readonly version: number;
} & (
  | { readonly action: 'regenerate'; readonly confirmed: true; readonly mode?: DramaImageEditMode; readonly feedback?: string; readonly references?: readonly DramaReviewReference[] }
  | { readonly action: 'replace'; readonly replacement: DramaReviewReference }
  | { readonly action: 'restore'; readonly restoreVersion: number }
);

export interface WorkflowAppTurnaroundState extends DramaImageDirection {
  readonly editMode?: DramaImageEditMode;
  readonly editBase?: DramaReviewReference;
  /** Additional inputs bound only to the requested revision of this image. */
  readonly editReferences?: readonly DramaReviewReference[];
  readonly version: number;
  readonly prompt: string;
  readonly mediaJobId?: string;
  readonly assetId?: string;
  readonly versionId?: string;
  readonly url?: string;
  readonly status: WorkflowAppStepStatus;
  readonly progress?: number;
  readonly stage?: string;
  readonly confirmedAt?: string;
  readonly feedback?: string;
  readonly error?: string;
  readonly versions?: readonly WorkflowAppTurnaroundVersion[];
}

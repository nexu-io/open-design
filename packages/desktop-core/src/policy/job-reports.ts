import type { CanonicalError, JobReport } from "@open-design/bridge-contract";

// The view and job frequency limits both use the unqualified quota error.
// Document capacity is separately tagged and cannot be fixed by a short wait.
export function jobReportRetryable(error: CanonicalError): boolean {
  return error.retryable || (error.code === "QUOTA_EXCEEDED" && error.subcode === undefined);
}

export interface JobResponseRef {
  readonly requestId: string;
  readonly jobId?: string | undefined;
  readonly order: number;
  readonly at: number;
}

export const earlyJobResponseMs = 5_000;

export function recentJobResponses(refs: readonly JobResponseRef[], now: number): readonly JobResponseRef[] {
  return refs.filter(ref => now - ref.at < earlyJobResponseMs).slice(-8);
}

export interface JobObservation {
  readonly state: Extract<JobReport["state"], "SUCCEEDED" | "FAILED"> | null;
  readonly active: boolean;
  readonly updatedAt: number | undefined;
}

export type JobProof = JobObservation & Pick<JobResponseRef, "order" | "at">;

export function reduceJobProof(
  previous: JobProof | undefined, ref: JobResponseRef, observation: JobObservation,
): JobProof {
  const next = { ...observation, order: ref.order, at: ref.at };
  if (!previous) return next;
  // Request order breaks ties only. A slow, earlier query can observe a
  // newer server revision than a fast query sent after it.
  if (previous.updatedAt !== undefined && next.updatedAt !== undefined) {
    if (previous.updatedAt !== next.updatedAt) return next.updatedAt > previous.updatedAt ? next : previous;
    if (previous.state && next.state && previous.state !== next.state) {
      const last = next.order > previous.order ? next : previous;
      return { ...last, state: null };
    }
  } else {
    // A progress row without a revision cannot undo a versioned terminal.
    if (previous.state && previous.updatedAt !== undefined && next.active) return previous;
    if (next.state && next.updatedAt !== undefined && previous.active) return next;
  }
  return next.order > previous.order ? next : previous;
}

// A versioned terminal is final unless a conflict has already been observed.
export function jobProofReady(proof: JobProof | undefined, reading: ReadonlySet<number>): proof is JobProof {
  if (!proof?.state) return false;
  if (proof.updatedAt !== undefined) return true;
  for (const order of reading) if (order > proof.order) return false;
  return true;
}

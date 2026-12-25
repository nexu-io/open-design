import type { CanonicalError, JobReport } from "@open-design/bridge-contract";

// The view and job frequency limits both use the unqualified quota error.
// Document capacity is separately tagged and cannot be fixed by a short wait.
export function jobReportRetryable(error: CanonicalError): boolean {
  return error.retryable || (error.code === "QUOTA_EXCEEDED" && error.subcode === undefined);
}

export interface JobResponseRef {
  readonly requestId: string;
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

// Sequence is assigned at request start, never at body-read completion.
// A later query can still return an older server revision. Ordinary progress
// cannot undo a terminal result. New contradictory rows still invalidate it.
export function reduceJobProof(
  previous: JobProof | undefined, ref: JobResponseRef, observation: JobObservation,
): JobProof {
  if (previous) {
    if (ref.order <= previous.order) return previous;
    if (previous.updatedAt !== undefined && observation.updatedAt !== undefined &&
        observation.updatedAt < previous.updatedAt) return previous;
    if (previous.state && observation.active) return previous;
  }
  return { ...observation, updatedAt: observation.updatedAt ?? previous?.updatedAt, order: ref.order, at: ref.at };
}

// A stalled older read cannot supersede this result. A newer one still can.
export function jobProofReady(proof: JobProof | undefined, reading: ReadonlySet<number>): proof is JobProof {
  if (!proof?.state) return false;
  for (const order of reading) if (order > proof.order) return false;
  return true;
}

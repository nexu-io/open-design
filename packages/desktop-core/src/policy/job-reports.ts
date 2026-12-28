import type { CanonicalError, JobReport } from "@open-design/bridge-contract";

// The view and job frequency limits both use the unqualified quota error.
// Document capacity is separately tagged and cannot be fixed by a short wait.
export function jobReportRetryable(error: CanonicalError): boolean {
  return error.retryable || (error.code === "QUOTA_EXCEEDED" && error.subcode === undefined);
}

export interface JobResponseRef {
  readonly requestId: string;
  readonly jobId?: string | undefined;
  readonly at: number;
}

export const earlyJobResponseMs = 5_000;

export function recentJobResponses(refs: readonly JobResponseRef[], now: number): readonly JobResponseRef[] {
  return refs.filter(ref => now - ref.at < earlyJobResponseMs).slice(-8);
}

export interface JobObservation {
  readonly state: Extract<JobReport["state"], "SUCCEEDED" | "FAILED"> | null;
  readonly updatedAt: number;
  readonly conflict?: true;
}

export type JobProof = JobObservation & Pick<JobResponseRef, "at">;

export function reduceJobProof(
  previous: JobProof | undefined, ref: JobResponseRef, observation: JobObservation,
): JobProof {
  const next = { ...observation, at: ref.at };
  if (!previous || next.updatedAt > previous.updatedAt) return next;
  if (next.updatedAt < previous.updatedAt || previous.conflict) return previous;
  if (next.conflict || (previous.state && next.state && previous.state !== next.state))
    return { ...next, state: null, conflict: true };
  if (!next.state || (previous.state && previous.at >= next.at)) return previous;
  return next;
}

export function jobProofReady(proof: JobProof | undefined): proof is JobProof {
  return !!proof?.state;
}

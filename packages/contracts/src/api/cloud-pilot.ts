/** Public Cloud API payloads. Session identity and authorization leases stay on the server. */
export interface DesignPilotStart {
  requestId: string;
  text: string;
}

export interface DesignPilotRun {
  requestId: string;
  state: 'queued' | 'running' | 'completed' | 'cancelled' | 'failed';
  text?: string;
  reason?: 'quota_exceeded';
  /** Committed project revision and version ID when Pilot wrote back changes. */
  revision?: string;
  versionId?: string;
  /** Final answer metrics only. AMR owns billing and settlement. */
  usage?: { input: number; output: number; total: number; cost: number };
}

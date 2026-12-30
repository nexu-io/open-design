export type PaidGenerationPolicy = 'auto' | 'ask' | 'forbid';

/** Versioned, per-input paid media policy understood by Pilot. */
export type PilotMediaPolicy = { version: 1; mode: PaidGenerationPolicy };

export type PilotInputPolicy = {
  /** The immutable policy sent with this input. Absent on records created before policy forwarding. */
  mediaPolicy?: PilotMediaPolicy;
  /** Product selected from the authorized turn target. Absent for legacy and ambiguous turns. */
  mediaProduct?: 'design' | 'game';
  /** Local approval UI eligibility at admission, not a Pilot wire field. */
  approvalUiEnabled?: true;
  /** Fail-fast setting captured at admission so retries keep the same controlled policy. */
  failFastOnApproval?: boolean;
  /** Approval wait timeout (ms) captured at admission so retries keep the same controlled policy. */
  approvalTimeoutMs?: number;
};

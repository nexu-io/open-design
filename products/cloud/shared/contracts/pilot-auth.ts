/** Types the Agent gateway shares with the hosted Pilot authorization code. Types only: nothing loads at runtime. */

export interface AmrPilotIdentity {
  actor: string;
  workspace: string;
}

/**
 * A signed-in browser session whose AMR identity is checked before its Pilot grants are issued, renewed or taken
 * over. `readIdentity()` gives null only once the session ended (signed out or expired), and `unknown` while the
 * session is active but its AMR identity is missing from the auth cache, which is not a sign-out (OPEND-6259).
 */
export interface AmrPilotSession {
  key: string;
  readIdentity(): Promise<AmrPilotIdentity | 'unknown' | null>;
}

export interface AmrPilotRenewedGrant extends AmrPilotIdentity {
  id: string;
  expires: string;
}

export interface AmrPilotGrant extends AmrPilotRenewedGrant {
  token: string;
}

/** The grant operations of `AmrPilotAuthClient` that the gateway calls. */
export interface AmrPilotGrantClient {
  issuePilotGrant(identity: AmrPilotIdentity): Promise<AmrPilotGrant>;
  renewPilotGrant(
    grant: Pick<AmrPilotGrant, 'id' | 'actor' | 'workspace'>,
    options?: { signal?: AbortSignal },
  ): Promise<AmrPilotRenewedGrant>;
  revokePilotGrant(grant: Pick<AmrPilotGrant, 'id' | 'actor'>): Promise<void>;
}

export interface PilotTurnClaims {
  readonly workspaceId: string;
  readonly userId: string;
  readonly chatId: string;
  /** The Pilot input request ID of the turn. */
  readonly turnId: string;
}

/** What Pilot receives for one turn, and again from each refresh. */
export interface PilotTurnTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
  /** Seconds until the access token expires. */
  readonly expiresIn: number;
}

/** What the cloud bridge uses to give each Pilot turn its tokens and to end them with the turn. */
export interface PilotTurnTokenIssuer {
  issue(claims: PilotTurnClaims): Promise<PilotTurnTokens>;
  revoke(turnId: string): Promise<void>;
}

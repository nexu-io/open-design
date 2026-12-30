export interface WebLensPublicConfig {
  readonly app: string;
  readonly environment: string;
  readonly release?: string;
  readonly scopeId?: string;
  readonly tracker?: {
    readonly spmA: string;
    readonly endpoint?: string;
  };
  readonly monitor?: {
    readonly dsn: string;
    readonly tracesSampleRate?: number;
    readonly errorSampleRate?: number;
  };
}

export interface AnalyticsConfigResponse {
  enabled: boolean;
  env: string;
  key: string | null;
  host: string | null;
  installationId?: string | null;
  identityMode?: 'daemon' | 'browser';
  lens?: WebLensPublicConfig;
}

/** Input for the standalone API's best-effort server export event. */
export interface DesignExportCompletion {
  workId: string;
  scenario: string | undefined;
  format: string | undefined;
  outcome: 'success' | 'failure' | 'cancelled';
  error?: unknown;
  startedMs: number;
  finishedMs: number;
  actor: {
    appUserId: string;
    workspaceId: string;
    workspaceType: 'personal' | 'team';
  } | undefined;
}

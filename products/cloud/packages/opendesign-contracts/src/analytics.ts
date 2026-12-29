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

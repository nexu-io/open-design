export type OAuthAuthMethod = 'none' | 'client_secret_post' | 'client_secret_basic';

export interface OAuthClientRecord {
  clientId: string;
  clientSecretHash: string | null;
  clientName: string;
  redirectUris: string[];
  grantTypes: string[];
  tokenEndpointAuthMethod: OAuthAuthMethod;
  createdAt: Date;
}

export interface OAuthAuthCodeRecord {
  codeHash: string;
  clientId: string;
  userId: string;
  workspaceId: string;
  redirectUri: string;
  scope: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  resource: string | null;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

export interface OAuthTokenRecord {
  id: string;
  clientId: string;
  clientName?: string | null;
  userId: string;
  workspaceId: string;
  accessTokenHash: string;
  refreshTokenHash: string | null;
  scope: string;
  resource: string | null;
  accessExpiresAt: Date;
  refreshExpiresAt: Date | null;
  lastUsedAt?: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

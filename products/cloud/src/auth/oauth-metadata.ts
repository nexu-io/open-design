import type { OAuth21Config } from './oauth21.ts';

/**
 * RFC 9728 OAuth 2.0 Protected Resource Metadata document.
 */
export function buildProtectedResourceMetadata(cfg: OAuth21Config): Record<string, unknown> {
  return {
    resource: cfg.resourceUrl,
    authorization_servers: [cfg.issuer],
    bearer_methods_supported: ['header'],
    scopes_supported: [...cfg.supportedScopes],
    resource_name: 'OpenDesign Workbench MCP',
  };
}

/**
 * RFC 8414 OAuth 2.0 Authorization Server Metadata document (proxy mode).
 */
export function buildAuthorizationServerMetadata(cfg: OAuth21Config): Record<string, unknown> {
  const base = cfg.publicOrigin;
  return {
    issuer: cfg.issuer,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    revocation_endpoint: `${base}/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    authorization_response_iss_parameter_supported: true,
    scopes_supported: [...cfg.supportedScopes],
  };
}

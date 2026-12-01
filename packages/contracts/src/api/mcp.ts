// External MCP (Model Context Protocol) server configuration.
//
// OpenDesign acts as an MCP CLIENT here: the user configures one or more
// external MCP servers (stdio, SSE, or streamable HTTP), and the daemon
// surfaces those servers to the underlying agent (Claude Code, ACP agents,
// etc.) at spawn time so the agent can call their tools.
//
// This file is the wire-level shape between the web UI and the daemon. The
// daemon persists the same shape to <dataDir>/mcp-config.json and rewrites
// per-spawn config files (e.g. project-cwd `.mcp.json` for Claude Code).

export type McpTransport = 'stdio' | 'sse' | 'http';
export type McpAuthMode = 'none' | 'oauth';

export interface McpServerConfig {
  /** Stable slug (lowercase, alphanumeric + dash/underscore). Doubles as the
   * MCP server name passed to agents. */
  id: string;
  /** Optional human label shown in the UI. Falls back to `id`. */
  label?: string;
  /** Optional template id this entry was instantiated from. Lets the UI
   * render the template's logo/help text without re-deriving from the URL. */
  templateId?: string;
  /** `catalog` when the entry was added from the online MCP catalog. The
   * daemon re-checks the host of such servers before each agent run. */
  origin?: 'catalog';
  /** Transport selector. `http` is "streamable HTTP" per MCP spec; `sse` is
   * the older Server-Sent-Events variant some servers (Higgsfield) still
   * publish. Both flow through the same upstream URL field. */
  transport: McpTransport;
  /** Master enable switch. Disabled entries are persisted but skipped at
   * spawn so users can keep credentials around without them being wired into
   * every run. */
  enabled: boolean;
  /** HTTP/SSE only: whether OpenDesign should offer its managed OAuth flow.
   * `none` means no daemon-managed OAuth; credentials, if any, are supplied
   * by headers or by a trusted local server. */
  authMode?: McpAuthMode;

  // ── stdio ──
  command?: string;
  args?: string[];
  env?: Record<string, string>;

  // ── sse / http ──
  url?: string;
  headers?: Record<string, string>;
}

export interface McpConfig {
  servers: McpServerConfig[];
}

/** An optional environment variable / header field a template needs the user
 * to supply before the server can start. The UI renders these as inputs. */
export interface McpTemplateField {
  key: string;
  label?: string;
  required?: boolean;
  placeholder?: string;
  /** Render the value with a password-style input (api keys, tokens). */
  secret?: boolean;
}

/** Coarse-grained category used to group templates in the picker UI so the
 * 30+ built-in entries stay scannable. Stable string union — adding a new
 * category requires a matching entry in `CATEGORY_ORDER` on the web side
 * so the group has a label / display order. */
export type McpTemplateCategory =
  | 'image-generation'
  | 'image-editing'
  | 'web-capture'
  | 'design-systems'
  | 'ui-components'
  | 'data-viz'
  | 'publishing'
  | 'utilities';

/** A built-in MCP server preset surfaced in the Settings UI's "Add MCP
 * server" picker. Selecting one fills in the form with defaults; the
 * resulting `McpServerConfig` is saved like any custom entry. */
export interface McpTemplate {
  id: string;
  label: string;
  description: string;
  transport: McpTransport;
  /** HTTP/SSE only. Defaults are inferred by URL when omitted. */
  authMode?: McpAuthMode;
  /** Picker grouping. Required so the UI can always find a home for the
   * template — fall back to `utilities` for true grab-bag entries. */
  category: McpTemplateCategory;
  /** Marketing-grade homepage / docs URL. Optional. */
  homepage?: string;
  /** A one-liner the user can paste into the chat composer to try this MCP
   * server end-to-end. Surfaced in the Settings UI both inside the picker
   * and inline on each saved row, so the user always has at least one
   * concrete idea of what tools this server unlocks. Optional. */
  example?: string;

  // stdio template defaults
  command?: string;
  args?: string[];
  envFields?: McpTemplateField[];

  // sse / http template defaults
  url?: string;
  headerFields?: McpTemplateField[];
}

export interface McpServersResponse {
  servers: McpServerConfig[];
  templates: McpTemplate[];
  /** Whether `GET /api/mcp/catalog` is available on this daemon. Absent on
   * daemons that predate the online catalog; treat that as `false`. */
  catalogEnabled?: boolean;
}

export interface UpdateMcpServersRequest {
  servers: McpServerConfig[];
}

// ─────────────────────────────────────────────────────────────────────
// Daemon-owned OAuth flow for HTTP / SSE MCP servers.
//
// The daemon hosts the OAuth client end-to-end so cloud deployments work
// without a transient `localhost:<port>` listener and so the issued token
// survives across agent turns. Tokens are persisted server-side and are
// injected as `Authorization: Bearer …` headers into the per-spawn
// `.mcp.json` the daemon writes for Claude Code.
// ─────────────────────────────────────────────────────────────────────

/** Body for `POST /api/mcp/oauth/start`. */
export interface StartMcpOAuthRequest {
  /** id of an already-saved McpServerConfig (transport must be http or sse). */
  serverId: string;
}

/** Response from `POST /api/mcp/oauth/start`. The web UI should
 * `window.open(authorizeUrl, '_blank', 'noopener,noreferrer=no')` so the
 * provider's auth page opens in a new tab; the callback HTML then
 * `postMessage`s the result back to the opener. */
export interface StartMcpOAuthResponse {
  authorizeUrl: string;
  /** Echoed back so the UI can correlate with the postMessage payload. */
  state: string;
  /** The exact `redirect_uri` the daemon registered with the provider —
   * useful for diagnosing redirect-mismatch errors. */
  redirectUri: string;
}

/** Response from `GET /api/mcp/oauth/status?serverId=…`. */
export interface McpOAuthStatusResponse {
  connected: boolean;
  /** Epoch ms when the access token expires. `null` when the provider
   * issued a non-expiring token. Absent when not connected. */
  expiresAt?: number | null;
  /** Space-separated scopes the issued token is good for. */
  scope?: string | null;
  /** Epoch ms when the token was first persisted. */
  savedAt?: number;
}

/** Body for `POST /api/mcp/oauth/disconnect`. */
export interface DisconnectMcpOAuthRequest {
  serverId: string;
}

/** Shape of the `postMessage` payload the OAuth callback page emits to
 * its opener (and broadcasts on the `open-design-mcp-oauth` channel). */
export type McpOAuthPostMessage =
  | { type: 'mcp-oauth'; ok: true; serverId: string | null }
  | { type: 'mcp-oauth'; ok: false; message: string | null };

// ─────────────────────────────────────────────────────────────────────
// Online MCP server catalog (`GET /api/mcp/catalog`).
//
// The daemon proxies an MCP registry (the official one by default, or a
// subregistry set through `OD_MCP_CATALOG_URL`) and maps each entry to
// the same fields the "Add MCP server" form uses. Entries are third-party
// data: the web UI only uses them to prefill the form, never to save a
// server on its own.
// ─────────────────────────────────────────────────────────────────────

/** An env var or header a catalog entry declares. Values are never sent
 * for secret fields; `defaultValue` is only set for non-secret fields with
 * a literal default in the registry. */
export interface McpCatalogField extends McpTemplateField {
  description?: string;
  defaultValue?: string;
}

/** One way to run a catalog entry, already reduced to the form's shape. */
export interface McpCatalogInstallOption {
  /** `remote` = hosted HTTP/SSE endpoint, `package` = local stdio process. */
  kind: 'remote' | 'package';
  transport: McpTransport;
  // remote
  url?: string;
  authMode?: McpAuthMode;
  headerFields?: McpCatalogField[];
  // package (stdio)
  registryType?: 'npm' | 'pypi' | 'oci';
  command?: string;
  args?: string[];
  envFields?: McpCatalogField[];
}

export interface McpCatalogEntry {
  /** Registry name, e.g. `io.github.example/weather`. */
  name: string;
  /** Slug that passes the server id rule. The UI still de-duplicates it
   * against the ids already in the list. */
  suggestedId: string;
  title: string;
  description: string;
  version: string;
  status: 'active' | 'deprecated';
  repositoryUrl?: string;
  websiteUrl?: string;
  updatedAt?: string;
  /** Remote options first, then stdio packages. Never empty. */
  install: McpCatalogInstallOption[];
}

export interface McpCatalogResponse {
  servers: McpCatalogEntry[];
  nextCursor: string | null;
  source: {
    url: string;
    /** True when the source is the official MCP Registry. */
    official: boolean;
  };
  /** Epoch ms of the upstream fetch the data comes from, or null when
   * there is no data at all. */
  fetchedAt: number | null;
  /** True when the data comes from the cache because the registry could
   * not be reached. */
  stale: boolean;
  /** True when the registry could not be reached and nothing was cached. */
  unavailable: boolean;
}

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { CloudMcpAuthStatus } from "@open-design/bridge-contract";
import { endpoint as DEFAULT_MCP_ENDPOINT } from "../os-security/agent-cli.js";
import {
  buildSecretBinding,
  type LocalAgentSecretVault,
} from "../os-security/secret-vault.js";
import type { LocalAgentStore, StoredOAuthTokenRow } from "../storage/local-agent-store.js";
import { httpJson, trimTrailingSlash, type HttpTransportFetch } from "./http-client.js";

export interface OAuthMetadata {
  readonly issuer: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly registrationEndpoint?: string | undefined;
  readonly revocationEndpoint?: string | undefined;
}

export interface CloudMcpAuthorizeRequest {
  readonly url: string;
  readonly redirectUri: string;
  readonly signal: AbortSignal;
  readonly cancel: (reason?: string) => void;
  readonly fallbackToSystemBrowser: () => Promise<void>;
}

export interface CloudMcpOAuthClientOptions {
  readonly store: LocalAgentStore;
  readonly vault: LocalAgentSecretVault;
  readonly accountKey: () => string;
  readonly accountId: () => string | null;
  readonly mcpEndpoint?: string | undefined;
  readonly openExternalUrl: (url: string) => Promise<void> | void;
  readonly openAuthorizeUrl?: ((request: CloudMcpAuthorizeRequest) => Promise<void> | void) | undefined;
  readonly transportFetch?: HttpTransportFetch | undefined;
  readonly now?: (() => number) | undefined;
}

function base64Url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export class CloudMcpOAuthClient {
  private readonly store: LocalAgentStore;
  private readonly vault: LocalAgentSecretVault;
  private readonly getAccountKey: () => string;
  private readonly getAccountId: () => string | null;
  private readonly mcpEndpoint: string;
  private readonly openExternalUrl: (url: string) => Promise<void> | void;
  private readonly openAuthorizeUrl?: ((request: CloudMcpAuthorizeRequest) => Promise<void> | void) | undefined;
  private readonly transportFetch?: HttpTransportFetch | undefined;
  private readonly now: () => number;
  private cachedToolCount: number | null = null;
  private lastError: string | null = null;
  private readonly inflightRefreshByAccount = new Map<string, Promise<string | null>>();
  private activeInteractiveAbort: AbortController | null = null;

  public constructor(options: CloudMcpOAuthClientOptions) {
    this.store = options.store;
    this.vault = options.vault;
    this.getAccountKey = options.accountKey;
    this.getAccountId = options.accountId;
    this.mcpEndpoint = options.mcpEndpoint ?? DEFAULT_MCP_ENDPOINT;
    this.openExternalUrl = options.openExternalUrl;
    this.openAuthorizeUrl = options.openAuthorizeUrl;
    this.transportFetch = options.transportFetch;
    this.now = options.now ?? (() => Date.now());
  }

  public getEndpoint(): string {
    return this.mcpEndpoint;
  }

  public setToolCount(count: number | null): void {
    this.cachedToolCount = count;
  }

  public setLastError(error: string | null): void {
    this.lastError = error;
  }

  public resetAccountState(): void {
    this.cachedToolCount = null;
    this.lastError = null;
    this.inflightRefreshByAccount.clear();
    if (this.activeInteractiveAbort) {
      this.activeInteractiveAbort.abort();
      this.activeInteractiveAbort = null;
    }
  }

  public async getStatus(): Promise<CloudMcpAuthStatus> {
    const accountKey = this.getAccountKey();
    const row = this.store.getOAuthToken(accountKey);
    if (!row || row.endpoint !== this.mcpEndpoint) {
      return {
        connected: false,
        endpoint: this.mcpEndpoint,
        accountId: this.getAccountId(),
        workspaceId: null,
        expiresAtMs: null,
        scope: null,
        toolCount: this.cachedToolCount,
        lastError: this.lastError,
      };
    }
    const access = await this.unsealAccess(row);
    const expiredWithoutRefresh = !row.encryptedRefreshB64 && row.expiresAtMs <= this.now();
    return {
      connected: access !== null && access.length > 0 && !expiredWithoutRefresh,
      endpoint: this.mcpEndpoint,
      accountId: this.getAccountId(),
      workspaceId: row.workspaceId,
      expiresAtMs: row.expiresAtMs,
      scope: row.scope,
      toolCount: this.cachedToolCount,
      lastError: this.lastError,
    };
  }

  public async saveDirectAccessToken(input: {
    readonly accountKey?: string | undefined;
    readonly accessToken: string;
    readonly refreshToken?: string | undefined;
    readonly expiresAtMs?: number | undefined;
    readonly scope?: string | undefined;
    readonly workspaceId?: string | undefined;
    readonly clientId?: string | undefined;
    readonly redirectUri?: string | undefined;
  }): Promise<CloudMcpAuthStatus> {
    const accountKey = input.accountKey ?? this.getAccountKey();
    const cleanAccess = input.accessToken.trim();
    const cleanRefresh = input.refreshToken?.trim() || null;

    const sealedAccess = await this.vault.seal(
      buildSecretBinding({
        scope: accountKey,
        env: "desktop",
        id: accountKey,
        kind: "cloud-mcp-access",
        baseUrl: this.mcpEndpoint,
      }),
      cleanAccess,
    );
    const sealedRefresh = cleanRefresh
      ? await this.vault.seal(
          buildSecretBinding({
            scope: accountKey,
            env: "desktop",
            id: accountKey,
            kind: "cloud-mcp-refresh",
            baseUrl: this.mcpEndpoint,
          }),
          cleanRefresh,
        )
      : null;

    const nowMs = this.now();
    this.store.upsertOAuthToken({
      accountKey,
      endpoint: this.mcpEndpoint,
      clientId: input.clientId ?? "open-design-desktop-local-agent",
      redirectUri: input.redirectUri ?? "http://127.0.0.1/callback",
      scope: input.scope ?? null,
      workspaceId: input.workspaceId ?? null,
      expiresAtMs: input.expiresAtMs ?? nowMs + 3600_000,
      encryptedAccessB64: sealedAccess.ciphertextB64,
      encryptedRefreshB64: sealedRefresh?.ciphertextB64 ?? null,
      updatedAtMs: nowMs,
    });
    this.lastError = null;
    return this.getStatus();
  }

  public async discoverMetadata(): Promise<OAuthMetadata> {
    const origin = new URL(this.mcpEndpoint).origin;

    const resourceMeta = await httpJson<Record<string, unknown>>({
      method: "GET",
      url: `${origin}/.well-known/oauth-protected-resource`,
      timeoutMs: 12_000,
      transportFetch: this.transportFetch,
    }).catch(() => {
      // fail-open: fall back to authorization server metadata when RFC 9728 endpoint is absent
      return null;
    });

    let authIssuer = origin;
    if (resourceMeta && resourceMeta.statusCode === 200 && isRecord(resourceMeta.data)) {
      const servers = resourceMeta.data.authorization_servers;
      if (Array.isArray(servers) && typeof servers[0] === "string" && servers[0].trim()) {
        authIssuer = trimTrailingSlash(servers[0].trim());
      }
    }

    const authMeta = await httpJson<Record<string, unknown>>({
      method: "GET",
      url: `${authIssuer}/.well-known/oauth-authorization-server`,
      timeoutMs: 12_000,
      transportFetch: this.transportFetch,
    }).catch(() => {
      // fail-open: fall back to standard /oauth/* endpoints when discovery metadata is absent
      return null;
    });

    if (authMeta && authMeta.statusCode === 200 && isRecord(authMeta.data)) {
      return {
        issuer: authIssuer,
        authorizationEndpoint:
          typeof authMeta.data.authorization_endpoint === "string"
            ? authMeta.data.authorization_endpoint
            : `${authIssuer}/oauth/authorize`,
        tokenEndpoint:
          typeof authMeta.data.token_endpoint === "string"
            ? authMeta.data.token_endpoint
            : `${authIssuer}/oauth/token`,
        registrationEndpoint:
          typeof authMeta.data.registration_endpoint === "string"
            ? authMeta.data.registration_endpoint
            : `${authIssuer}/oauth/register`,
        revocationEndpoint:
          typeof authMeta.data.revocation_endpoint === "string"
            ? authMeta.data.revocation_endpoint
            : `${authIssuer}/oauth/revoke`,
      };
    }

    return {
      issuer: authIssuer,
      authorizationEndpoint: `${authIssuer}/oauth/authorize`,
      tokenEndpoint: `${authIssuer}/oauth/token`,
      registrationEndpoint: `${authIssuer}/oauth/register`,
      revocationEndpoint: `${authIssuer}/oauth/revoke`,
    };
  }

  public async connectInteractive(
    signalOrOptions?: AbortSignal | { readonly signal?: AbortSignal | undefined; readonly forceSystemBrowser?: boolean | undefined },
  ): Promise<CloudMcpAuthStatus> {
    const signal =
      signalOrOptions && "aborted" in signalOrOptions
        ? signalOrOptions
        : signalOrOptions?.signal;
    const forceSystemBrowser =
      signalOrOptions && !("aborted" in signalOrOptions)
        ? Boolean(signalOrOptions.forceSystemBrowser)
        : false;
    const targetAccountKey = this.getAccountKey();
    const internalAbort = new AbortController();
    this.activeInteractiveAbort?.abort();
    this.activeInteractiveAbort = internalAbort;
    const combinedSignal = signal ? AbortSignal.any([signal, internalAbort.signal]) : internalAbort.signal;

    const metadata = await this.discoverMetadata();
    const state = base64Url(randomBytes(24));
    const codeVerifier = base64Url(randomBytes(48));
    const codeChallenge = base64Url(createHash("sha256").update(codeVerifier).digest());

    const callbackServer = http.createServer();
    await new Promise<void>((resolve, reject) => {
      callbackServer.once("error", reject);
      callbackServer.listen(0, "127.0.0.1", () => resolve());
    });

    const address = callbackServer.address() as AddressInfo | null;
    if (!address) {
      callbackServer.close();
      throw new Error("Failed to bind loopback OAuth callback server");
    }
    const redirectUri = `http://127.0.0.1:${String(address.port)}/callback`;

    try {
      let clientId = "open-design-desktop-local-agent";
      if (metadata.registrationEndpoint) {
        const regRes = await httpJson<Record<string, unknown>>({
          method: "POST",
          url: metadata.registrationEndpoint,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            client_name: "Open Design Desktop Local Agent",
            redirect_uris: [redirectUri],
            grant_types: ["authorization_code", "refresh_token"],
            response_types: ["code"],
            token_endpoint_auth_method: "none",
          }),
          timeoutMs: 15_000,
          signal: combinedSignal,
          transportFetch: this.transportFetch,
        });
        if (
          regRes.statusCode >= 200 &&
          regRes.statusCode < 300 &&
          isRecord(regRes.data) &&
          typeof regRes.data.client_id === "string" &&
          regRes.data.client_id.trim()
        ) {
          clientId = regRes.data.client_id.trim();
        } else {
          const detail =
            isRecord(regRes.data) && typeof regRes.data.error_description === "string"
              ? regRes.data.error_description
              : `HTTP ${String(regRes.statusCode)}`;
          throw new Error(`OAuth dynamic client registration failed (${detail})`);
        }
      }

      const authUrl = new URL(metadata.authorizationEndpoint);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("client_id", clientId);
      authUrl.searchParams.set("redirect_uri", redirectUri);
      authUrl.searchParams.set("state", state);
      authUrl.searchParams.set("code_challenge", codeChallenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      authUrl.searchParams.set("resource", this.mcpEndpoint);

      let rejectInteractive: ((err: Error) => void) | null = null;
      const authCodePromise = new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error("OAuth authorization timed out after 180s"));
        }, 180_000);
        const onAbort = (): void => {
          clearTimeout(timer);
          reject(new Error("OAuth authorization cancelled"));
        };
        rejectInteractive = (err: Error) => {
          clearTimeout(timer);
          combinedSignal.removeEventListener("abort", onAbort);
          reject(err);
        };
        if (combinedSignal.aborted) {
          onAbort();
          return;
        }
        combinedSignal.addEventListener("abort", onAbort, { once: true });

        callbackServer.on("request", (req, res) => {
          let reqUrl: URL;
          try {
            reqUrl = new URL(req.url ?? "/", redirectUri);
          } catch {
            // fail-open: reject malformed callback request paths cleanly
            res.writeHead(400).end("Bad request");
            return;
          }
          if (reqUrl.pathname !== "/callback") {
            res.writeHead(404).end("Not found");
            return;
          }
          const returnedState = reqUrl.searchParams.get("state");
          const code = reqUrl.searchParams.get("code");
          const err = reqUrl.searchParams.get("error");
          if (err) {
            res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
            res.end("<html><body><h3>Authorization cancelled. You may close this tab.</h3></body></html>");
            clearTimeout(timer);
            combinedSignal.removeEventListener("abort", onAbort);
            reject(new Error(`OAuth authorization error: ${err}`));
            return;
          }
          const stateMatches =
            typeof returnedState === "string" &&
            Buffer.byteLength(returnedState, "utf8") === Buffer.byteLength(state, "utf8") &&
            timingSafeEqual(Buffer.from(returnedState, "utf8"), Buffer.from(state, "utf8"));
          if (!code || !stateMatches) {
            res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
            res.end("<html><body><h3>Invalid OAuth state. Please retry from Open Design Desktop.</h3></body></html>");
            return;
          }
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          res.end("<html><body><h3>Open Design Cloud MCP connected. You may close this tab.</h3></body></html>");
          clearTimeout(timer);
          combinedSignal.removeEventListener("abort", onAbort);
          resolve(code);
        });
      });

      const authHref = authUrl.toString();
      if (!forceSystemBrowser && this.openAuthorizeUrl) {
        await this.openAuthorizeUrl({
          url: authHref,
          redirectUri,
          signal: combinedSignal,
          cancel: (reason) => {
            rejectInteractive?.(new Error(reason ?? "OAuth authorization cancelled"));
          },
          fallbackToSystemBrowser: async () => {
            await this.openExternalUrl(authHref);
          },
        });
      } else {
        await this.openExternalUrl(authHref);
      }
      const code = await authCodePromise;

      const form = new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: codeVerifier,
      });

      const tokenRes = await httpJson<Record<string, unknown>>({
        method: "POST",
        url: metadata.tokenEndpoint,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form.toString(),
        timeoutMs: 20_000,
        signal: combinedSignal,
        transportFetch: this.transportFetch,
      });

      if (tokenRes.statusCode < 200 || tokenRes.statusCode >= 300 || !isRecord(tokenRes.data)) {
        throw new Error(`OAuth token exchange failed (${String(tokenRes.statusCode)})`);
      }

      const issuedAccessToken = typeof tokenRes.data.access_token === "string" ? tokenRes.data.access_token.trim() : "";
      if (!issuedAccessToken) {
        throw new Error("OAuth token response missing access_token");
      }
      const refreshToken = typeof tokenRes.data.refresh_token === "string" ? tokenRes.data.refresh_token.trim() : undefined;
      const expiresIn = typeof tokenRes.data.expires_in === "number" ? tokenRes.data.expires_in : 3600;
      const scope = typeof tokenRes.data.scope === "string" ? tokenRes.data.scope : undefined;
      const workspaceId = typeof tokenRes.data.workspace_id === "string" ? tokenRes.data.workspace_id : undefined;

      // Fail-closed against cross-account token persistence if desktop account changed mid-OAuth.
      if (this.getAccountKey() !== targetAccountKey) {
        throw new Error("Desktop account changed during OAuth flow; discarded token");
      }

      return this.saveDirectAccessToken({
        accountKey: targetAccountKey,
        accessToken: issuedAccessToken,
        refreshToken,
        expiresAtMs: this.now() + Math.max(60, expiresIn) * 1000,
        scope,
        workspaceId,
        clientId,
        redirectUri,
      });
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : "OAuth connection failed";
      throw error;
    } finally {
      if (this.activeInteractiveAbort === internalAbort) {
        this.activeInteractiveAbort = null;
      }
      callbackServer.close();
    }
  }

  public async getValidAccessToken(forceRefresh = false): Promise<string | null> {
    const accountKey = this.getAccountKey();
    const row = this.store.getOAuthToken(accountKey);
    if (!row || row.endpoint !== this.mcpEndpoint) return null;

    const access = await this.unsealAccess(row);
    if (!access) return null;

    const nowMs = this.now();
    const nearExpiry = row.expiresAtMs - nowMs <= 60_000;
    if (!forceRefresh && !nearExpiry) {
      return access;
    }
    if (!row.encryptedRefreshB64) {
      if (forceRefresh || row.expiresAtMs <= nowMs) return null;
      return access;
    }

    const existing = this.inflightRefreshByAccount.get(accountKey);
    if (existing) return existing;

    const promise = this.refreshAccessToken(row).finally(() => {
      if (this.inflightRefreshByAccount.get(accountKey) === promise) {
        this.inflightRefreshByAccount.delete(accountKey);
      }
    });
    this.inflightRefreshByAccount.set(accountKey, promise);
    return promise;
  }

  public async disconnect(): Promise<CloudMcpAuthStatus> {
    const accountKey = this.getAccountKey();
    const row = this.store.getOAuthToken(accountKey);
    if (row && row.endpoint === this.mcpEndpoint) {
      const access = await this.unsealAccess(row);
      const origin = new URL(row.endpoint).origin;
      if (access) {
        const body = new URLSearchParams({
          token: access,
          client_id: row.clientId,
        }).toString();
        await httpJson({
          method: "POST",
          url: `${origin}/oauth/revoke`,
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body,
          timeoutMs: 8_000,
          transportFetch: this.transportFetch,
        }).catch(() => {
          // fail-open: still delete local encrypted token even if upstream revocation is unreachable
          return null;
        });
      }
      this.store.deleteOAuthToken(accountKey);
    }
    this.cachedToolCount = null;
    this.lastError = null;
    return this.getStatus();
  }

  private async refreshAccessToken(row: StoredOAuthTokenRow): Promise<string | null> {
    if (!row.encryptedRefreshB64) return null;
    const refreshToken = await this.unsealRefresh(row);
    if (!refreshToken) return null;

    try {
      const metadata = await this.discoverMetadata();
      const form = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: row.clientId,
      });
      const res = await httpJson<Record<string, unknown>>({
        method: "POST",
        url: metadata.tokenEndpoint,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form.toString(),
        timeoutMs: 15_000,
        transportFetch: this.transportFetch,
      });
      if (res.statusCode < 200 || res.statusCode >= 300 || !isRecord(res.data)) {
        this.lastError = `Token refresh failed (${String(res.statusCode)})`;
        return null;
      }
      const nextAccess = typeof res.data.access_token === "string" ? res.data.access_token.trim() : "";
      if (!nextAccess) return null;
      const nextRefresh =
        typeof res.data.refresh_token === "string" && res.data.refresh_token.trim()
          ? res.data.refresh_token.trim()
          : refreshToken;
      const expiresIn = typeof res.data.expires_in === "number" ? res.data.expires_in : 3600;
      const scope = typeof res.data.scope === "string" ? res.data.scope : row.scope ?? undefined;

      // Guard against cross-account write if active account switched during refresh HTTP call.
      if (this.getAccountKey() !== row.accountKey) {
        return null;
      }

      await this.saveDirectAccessToken({
        accountKey: row.accountKey,
        accessToken: nextAccess,
        refreshToken: nextRefresh,
        expiresAtMs: this.now() + Math.max(60, expiresIn) * 1000,
        scope,
        workspaceId: row.workspaceId ?? undefined,
        clientId: row.clientId,
        redirectUri: row.redirectUri,
      });
      return nextAccess;
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : "Token refresh failed";
      return null;
    }
  }

  private async unsealAccess(row: StoredOAuthTokenRow): Promise<string | null> {
    try {
      const opened = await this.vault.unseal(
        buildSecretBinding({
          scope: row.accountKey,
          env: "desktop",
          id: row.accountKey,
          kind: "cloud-mcp-access",
          baseUrl: row.endpoint,
        }),
        row.encryptedAccessB64,
      );
      return opened.secret;
    } catch {
      // fail-open: corrupt or re-bound keychain slot triggers clean re-authorization
      return null;
    }
  }

  private async unsealRefresh(row: StoredOAuthTokenRow): Promise<string | null> {
    if (!row.encryptedRefreshB64) return null;
    try {
      const opened = await this.vault.unseal(
        buildSecretBinding({
          scope: row.accountKey,
          env: "desktop",
          id: row.accountKey,
          kind: "cloud-mcp-refresh",
          baseUrl: row.endpoint,
        }),
        row.encryptedRefreshB64,
      );
      return opened.secret;
    } catch {
      // fail-open: corrupt refresh token falls back to interactive re-auth
      return null;
    }
  }
}

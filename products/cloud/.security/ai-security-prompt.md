# OpenGame PR Security Review Checklist (Sensitive Paths)

Use this checklist for semantic security reviews whenever a PR touches authentication, billing/credits, cloud bridge routes, workers, preview headers, or deployment manifests.

Focus strictly on concrete, exploitable security regressions (do not report style nits):

1. **Auth, RBAC, PAT Scope, and Workspace Freeze (`read_only`)**
   - Do all write, bridge (`/cloud-api/super-agent/*`, `/cloud-api/games/*`), and billable endpoints enforce `assertWorkspaceWritable(auth)`, `hasMinRole(auth, 'editor')`, and write PAT scopes (`projects:write` / etc.)?
   - Does `pilotWriteAccess` verify real-time AMR write access rather than stale local membership alone?

2. **Cross-Workspace Billing Isolation & Concurrency**
   - When switching workspaces (`POST /workspaces/switch`) or resolving AMR pilot sessions (`amrPilotSessionCacheKey`), is the cache bound to the active request's `externalWorkspaceId` and invalidated on workspace switch?
   - Are generation/quota checks protected against TOCTOU concurrent overspend?

3. **Compute Amplification & Queue Exhaustion**
   - Do read-only or write endpoints that enqueue render/export/thumbnail/model/import jobs enforce `WindowedRateLimiter`, parameter quantization/deduplication, and per-workspace active job quotas?

4. **Worker Secret Isolation & Untrusted Media Parsing**
   - Are untrusted games, templates, HTML/SVG/XML, audio/video, and Base64 blobs processed in isolated subprocesses using `buildRenderSubprocessEnv` (never inheriting `DATABASE_URL`, `REDIS_URL`, `S3_SECRET_ACCESS_KEY`)?
   - Do `ffmpeg`/`ffprobe` invocations pass `-protocol_whitelist file` and explicit format/size/magic-byte checks? Do `sharp()` calls set `limitInputPixels`?
   - Do headless browsers use `launchDesignHeadlessBrowser` with sandbox + proxy/request interception enabled?

5. **Web Security Headers, OAuth 2.1, and Preview Sandboxing**
   - Do OAuth authorization pages (`GET /oauth/authorize`) set `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, `Referrer-Policy: no-referrer`, and `Cache-Control: no-store`, and consume `consent_token` atomically (`GETDEL`) bound to full OAuth parameters?
   - Do SVG/XML/HTML previews (`designPreviewHeaders`, `preview.ts`) enforce `Content-Security-Policy: sandbox` or `Content-Disposition: attachment`?

6. **Supply Chain & Gate Integrity**
   - Does the PR avoid adding vulnerable or local-only transitive dependencies (e.g. `miniprogram-ci`) into production runtime layers, and avoid weakening `.security/`, `.github/CODEOWNERS`, or `.github/workflows/security-gate.yml` without explicit owner approval?

Output format for automated reviewers:
```json
{
  "verdict": "PASS | BLOCK",
  "findings": [
    {
      "severity": "CRITICAL | HIGH",
      "file": "path/to/file.ts",
      "line": 1,
      "category": "authz | billing | dos | sandbox | web-headers | supply-chain",
      "attackPath": "Concrete exploit scenario",
      "fix": "Minimal remediation"
    }
  ]
}
```
Only return `BLOCK` when a concrete CRITICAL or HIGH exploit path exists.

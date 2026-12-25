# Single-user WebAuthn passkey gate (`open-design-auth`)

An optional authentication sidecar for personal, single-operator Docker deployments behind HTTPS. Instead of prompting for a long-lived `OD_API_TOKEN` via HTTP Basic Auth, it gates browser access behind a single enrolled WebAuthn passkey (registered via a one-time, self-burning enrollment link) and injects `Authorization: Bearer <OD_API_TOKEN>` upstream to OpenDesign over the internal Compose network.

## Security model

- **Single enrolled credential:** Only one passkey can be registered. Once registration completes, the enrollment token hash is wiped (`tokenHash: null`, `usedAt` timestamped) and `/_auth/enroll*` returns `410 Gone`.
- **Token storage:** Only the SHA-256 hash of the one-time enrollment token and session cookies is persisted in `open_design_passkey_data` (`/data/auth-state.json`, mode `0600`).
- **No external Basic/Bearer bypass:** Incoming `Authorization` headers are stripped before reaching OpenDesign. Browser navigation requires a valid `__Host-od_session` cookie (`Path=/; HttpOnly; Secure; SameSite=Lax`).
- **Sandboxed artifact preview support:** In addition to `__Host-od_session`, login/enrollment issues a session-bound read-only companion cookie (`__Secure-od_preview`, `Path=/api/projects/; HttpOnly; Secure; SameSite=None`), accepted **only** for `GET`/`HEAD` requests under `/api/projects/<projectId>/raw/...` so `<iframe sandbox="allow-scripts">` previews can load stylesheets and assets in Chromium-based browsers without relaxing CSRF protection on mutations (`DELETE`, `POST`, `PUT`, or non-`/raw/` endpoints). Unauthenticated `GET /api/projects/<id>/preview/<scope>/...` requests are forwarded without `Authorization` so OpenDesign validates its own short-lived preview scopes.
- **Persistent daemon data:** See root [`AGENTS.md`](../../AGENTS.md) → **Daemon data directory contract** for OpenDesign's own runtime storage rules; `open-design-auth` stores only passkey/session state in its own `/data` volume.

## Quick start

1. Configure `deploy/.env` (from `deploy/.env.example`):

   ```dotenv
   OD_API_TOKEN=<64-hex-token-from-openssl-rand-hex-32>
   OPEN_DESIGN_ALLOWED_ORIGINS=https://od.example.com
   OPEN_DESIGN_PASSKEY_RP_ID=od.example.com
   ```

2. Build and start the stack using the passkey override:

   ```bash
   cd deploy
   docker compose -f docker-compose.yml -f docker-compose.passkey.yml up -d --build
   ```

   `docker-compose.passkey.yml` removes the direct host port mapping from `open-design` and exposes `open-design-auth` on `127.0.0.1:${OPEN_DESIGN_PORT:-7456}` instead.

3. Place an HTTPS reverse proxy (Caddy, Nginx, Traefik, Nginx Proxy Manager, etc.) in front of `127.0.0.1:7456` (or `open-design-auth:8080` on a shared Docker network). WebAuthn requires HTTPS and an exact `RP_ID` domain match.

4. Generate a one-time enrollment URL (default 2-hour TTL):

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.passkey.yml \
     exec open-design-auth node /app/server.ts --generate-enroll
   ```

5. Open the printed `https://od.example.com/_auth/enroll?token=...` URL on your device and complete the passkey prompt. Once registered, the link is permanently burned and `/` unlocks for your browser session.

## Reverse proxy requirements

- Terminate TLS at the reverse proxy (`https://<RP_ID>`).
- Forward `Host`, `X-Forwarded-For` / `X-Real-IP`, `Origin`, and WebSocket `Upgrade` / `Connection` headers.
- Disable response buffering (`proxy_buffering off;` in Nginx) so SSE streams from OpenDesign flow without delay.

## Replacing your device (resetting the passkey)

`--generate-enroll` refuses to run while a passkey is already registered. To revoke the old passkey and all active sessions and mint a fresh one-time enrollment URL:

```bash
docker compose -f docker-compose.yml -f docker-compose.passkey.yml \
  exec open-design-auth node /app/server.ts --generate-enroll --reset
```

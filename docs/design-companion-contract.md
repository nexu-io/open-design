# OpenDesign Companion & SuperAgent Integration Contract (Plan A)

This document defines the bidirectional integration boundary between **OpenDesign** (`open-design`), the **platform shell** (`od-platform`), and the **platform-level SuperAgent** (`opengame` / SuperAgent service).

Under Plan A:
- **SuperAgent lives outside OpenDesign** (platform-level left sidebar / unified chat backend).
- **OpenDesign mounts as the right-hand companion canvas** (`?embedded=1` or `ctx.env.features.embedded === true`), disabling internal single-turn `CloudPilot`.
- **OpenDesign `cloud-api` remains the single source of truth** for Design project metadata, versions, comments, sharing, and Shelf bindings; SuperAgent mounts the exact same Shelf project into Pilot sandboxes and writes back revisions atomically.

---

## 1. Frontend DOM Bridge (`apps/web/shell/App.ts`)

All events are scoped to the mount container element `el` passed to `mount(el, ctx)` and automatically torn down on `unmount()` or shared-session revocation.

### 1.1 Design → Host (`od:design-companion`)

Cancelable `CustomEvent<CompanionEvent>` dispatched on `el`. Call `event.preventDefault()` to claim receipt (Design checks the return value to avoid duplicate fallback actions).

| `detail.type` | Allowed without `embedded=1` | Payload | Host Responsibility |
| --- | --- | --- | --- |
| `prompt` | Yes (Studio landing) | `{ type: 'prompt', prompt, scenario, templateId?, designSystemId? }` | Create/continue a SuperAgent turn with the prompt and attached template/brand kit. Return `preventDefault()` so Design clears the input without creating a blank fallback project. |
| `context` | Yes | `{ type: 'context', project: CompanionProjectContext \| null }` | Track active Design project (`projectId`, `workspaceId`, `title`, `entryPath`, `headRevision`, `currentVersionId`, `activeFile`, `canWrite`). Emitted with `project: null` on leave/unmount. |
| `attachments` | Embedded only | `{ type: 'attachments', attachments: DesignAttachment[] }` | Attach canvas comments (`kind: 'browser-annotation'`, `annotation.mode: 'design-comment'`, `projectId`, `revision`, `commentId`, `filePath`, `selector`, `region`, `screenshotUrl`) to SuperAgent chat input. |
| `layout` | Embedded only (reset always) | `{ type: 'layout', fullscreen: boolean, collapseNavigation: boolean }` | Collapse outer shell navigation when the Design file drawer opens or enters fullscreen; automatically reset to `{ fullscreen: false, collapseNavigation: false }` on unmount/revoke. |

### 1.2 Host → Design (`od:design-companion-command`)

`CustomEvent<CompanionCommand>` dispatched by the outer host on `el`. Invalid or traversal payloads are rejected by `parseCompanionCommand()`.

| `detail.type` | Payload | Design Behavior |
| --- | --- | --- |
| `refresh` | `{ type: 'refresh', projectId?, revision? }` | Immediately triggers `controller.pollNow()` (0 ms refresh after SuperAgent Shelf writeback). If `projectId` differs from the active route, navigates to `/projects/<projectId>`. |
| `open-project` | `{ type: 'open-project', projectId, filePath?: string \| null }` | Navigates the companion canvas to `/projects/<projectId>` (or `/projects/<projectId>/files/<filePath>`). |
| `select-file` | `{ type: 'select-file', projectId?, filePath }` | Switches the currently viewed file in the active project session. |

---

## 2. Backend S2S Shelf Bridge (`apps/cloud-api`)

Browser clients and public/mounted gateways **never** receive `shelfProjectId`. Trusted internal services (e.g., `opengame` SuperAgent backend) call `cloud-api` directly over the internal service network in `AUTH_MODE=oidc` using `OPENDESIGN_INTERNAL_API_TOKEN` (`x-internal-api-token` or `Authorization: Bearer`) plus explicit actor headers:

- `x-od-user-id`
- `x-od-workspace-id`
- `x-od-workspace-role` (`owner` | `editor` | `viewer`)
- `x-od-workspace-member-id`

> **Gateway & trust boundary**:
> - `od-platform` gateway must keep `/api/design/projects/*/shelf-binding` off its public route allowlist and must **never** inject `OPENDESIGN_INTERNAL_API_TOKEN` when proxying browser traffic (mounted gateways authenticate with Ed25519 `x-od-design-assertion`, which `isInternalApiRequest` explicitly rejects).
> - Because S2S `OPENDESIGN_INTERNAL_API_TOKEN` calls do not hold a browser OIDC cookie to query AMR billing lock state directly, the calling trusted backend (`opengame` SuperAgent) must verify workspace billing/lock eligibility with AMR before requesting writable mounts; `cloud-api` enforces `owner_app_user_id` + `owner_member_id` + `projectMode === 'editable'` + role writability.

### End-to-End Turn Lifecycle

1. **Create project (when starting from landing prompt / new design)**:
   - `POST /api/design/workspaces/:workspaceId/projects` with `{ templateId, requestId, title?, designSystemId?, visibility? }`
   - Returns `{ projectId, workspaceId, title, entryPath, headRevision, currentVersionId, ... }` (`201`).
2. **Resolve Shelf binding for Pilot sandbox mount**:
   - `GET /api/design/projects/:projectId/shelf-binding`
   - **Internal S2S (`AUTH_MODE=oidc`) only**: returns `404` for `AUTH_MODE=dev`, any cookie-bearing, browser-header (`origin`/`referer`/`sec-fetch-site`/`sec-fetch-dest`/`x-forwarded-*`/`x-od-design-assertion`), browser-session, or unauthenticated request.
   - Authorizes via Contract A (`project.read`) and returns:
     ```json
     {
       "projectId": "...",
       "workspaceId": "...",
       "shelfProjectId": "...",
       "shelfScopePath": "...",
       "title": "...",
       "entryPath": "index.html",
       "headRevision": "4",
       "currentVersionId": "...",
       "projectMode": "editable",
       "visibility": "team",
       "access": "rw",
       "capabilities": { "canWrite": true }
     }
     ```
   - `access` is `'rw'` only when `owner_app_user_id === x-od-user-id`, `owner_member_id === x-od-workspace-member-id`, `projectMode === 'editable'`, and the caller role is writable; otherwise `'ro'`.
3. **Mount into Pilot sandbox**:
   - SuperAgent passes `{ shelfProjectId, access }` into `pilot.createSession` / `pilot.mountProject` (`opengame` `gateway/cloud/pilot/sessions.ts` & `gateway/cloud/game-tools.ts`).
   - Pilot reads/writes files directly on Shelf and commits a new `shelfRevision`.
4. **Atomic writeback to OpenDesign version history**:
   - `POST /api/design/projects/:projectId/agent-changes` with `{ requestId, shelfRevision, summary }`
   - Records a `design_project_versions` row (`source: 'agent'`) and advances `design_projects.head_revision` / `current_version_id` idempotently.
5. **Instant companion canvas refresh**:
   - SuperAgent SSE stream emits the new revision to the host shell → host dispatches `od:design-companion-command` `{ type: 'refresh', projectId, revision }` on `el` → Design canvas updates immediately.
6. **Comment annotation handoff**:
   - `GET /api/design/projects/:projectId/comments` to read open annotations.
   - `PATCH /api/design/projects/:projectId/comments/batch-status` to mark resolved after SuperAgent completes the fix.

---

## 3. Cross-Repo Integration Checklist

- **`opengame` (`gateway/cloud/pilot/sessions.ts`, `gateway/cloud/game-tools.ts`)**:
  - Inject `deps.locateDesign` (`sessions.ts:205,417`) to resolve `shelfProjectId` and `access` via `GET /api/design/projects/:id/shelf-binding` (using `OPENDESIGN_INTERNAL_API_TOKEN` + actor headers) instead of `designProjectsFor()`.
  - Update `createDesign` (`game-tools.ts`) to create projects via `POST /api/design/workspaces/:ws/projects` → `GET /api/design/projects/:id/shelf-binding`, and record Pilot turn commits via `POST /api/design/projects/:id/agent-changes`.
- **`opengame` (`studio/src/super-agent/ArtifactBrowserPane.tsx`) / `od-platform` (`apps/shell/src/ui/ProductRoute.tsx`)**:
  - Mount OpenDesign with `embedded: true` (or `?embedded=1`) as the right-hand companion panel for `design-project` artifacts.
  - Subscribe on `session.element` (`el`) to `od:design-companion` (`prompt`, `context`, `attachments`, `layout`) and call `event.preventDefault()` to claim ownership.
  - Dispatch `od:design-companion-command` (`open-project`, `refresh`, `select-file`) on `el` as SuperAgent turns create or update Design artifacts.

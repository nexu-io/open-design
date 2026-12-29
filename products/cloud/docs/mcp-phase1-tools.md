# OpenMotion 一期 MCP Tool 契约与实现范围


## 结论与本次落地范围

本地候选包版本取自 `.codex-plugin/plugin.json`，避免误复用缺少模板目录接口的旧服务和宿主缓存；尚未发布。本地兼容配置 `phase1` 公开以下 39 个注册名称（4 个统一能力中心与资产元工具、18 个视频/工作区名含兼容媒体与资产名、4 个 Design Studio HTML 设计工具，以及 13 个 Game Studio 工具）。发现、调用门禁、接入元数据和构建使用同一注册表；旧名不可绕过调用。原有领域服务、Studio、渲染器和内部兼容 handler 保留。适配不只是改名：补了项目身份、批量导入、请求去重、版本和保存保护、取消终态、自动导出校验与统一原子能力来源追踪。

Skill 是指导文档，与公开 Tool 数量分开。本次架构收敛后，一期装入四个对称核心域 Skill：`openmotion-video`（通过 `workflows/*.md` 承接原创、局部编辑、模板出片、视频复刻、视频转模板五条视频路线及规则与测量脚本）、`openmotion-game`、`openmotion-design` 与按需支撑多模态素材生成的 `openmotion-media`，不新增自动创作算法或 Tool。原九个工程 Tool 保留，本次新增目录获取和模板详情入口；详见 [Skill 路由与能力边界](skills.md)。

## Shared template guide pages

Every catalog `preview.html` URL uses the maintained guide interface. It preserves that entry's own authored sequence, declared parameters, timing, reference film, rules and frames. The authored examples are motion illustrations, not verified reconstructions of the reference films. Entries without the supported declaration retain their own source preview and Agent handoff; no substitute film or unsupported trial fields are inserted. `?raw=1` and `motion.md` preserve the original source bytes.

`openmotion_create_project` accepts optional `guideDraft: { title, accent }` with `projectType=template` and the exact catalog `templateId`. It validates the selected guide's declaration and copies that guide's own canvas code, duration and motion document into an independent native project. Title and accent are declared as native variables for Agent editing; the JavaScript source remains available for deeper edits. The current Studio layout does not expose a Variables panel, so the guide does not promise that control. The original reference is not automatically recreated, no export is started, and the source catalog is not modified. Existing request-id deduplication and version/history protection apply. Replay the complete original creation payload, including namingLanguage, when retrying the same draft. Creation errors explicitly marked applied=false confirm that the unregistered project was cleaned up; only those permit a fresh requestId. Transport loss and unknown outcomes must retain the original request. The Studio MCP handbook exposes the same copyable guide-example scenario with its prerequisites and limits. Studio's direct and sandbox-embedded guide actions use the same authority.

## MCP transports and versions

Both stdio and Streamable HTTP at `/mcp` support the `2026-07-28` stateless protocol. Clients use `server/discover` and declare capabilities on each request. Streamable HTTP also requires the version and method headers, plus the name header when the method calls for one. Older clients can continue using `initialize` and the existing HTTP session flow on the same endpoint. Game and project IDs should be supplied explicitly when the protocol is stateless.

Local public connections default to the `opendesign` Kernel v2 profile. Clients can use `opendesign_discover` and `tools/list` to inspect their workspace. `OPENDESIGN_MCP_KERNEL=legacy` selects the local `phase1` compatibility tools described below. The OpenMotion cloud `/mcp` endpoint uses `phase1-cloud` with 22 registered domain names. Its four Design Studio tools return `FEATURE_DEFERRED_P2` in Phase 1. Game tools and the four local capability/asset meta-tools are available through local profiles. Cloud asset imports support upload tickets, public HTTPS URLs and pinned workspace library assets. See [the per-profile registration lists](../shared/mcp-profiles.json).

### Local gateway HTTP authorization

Direct loopback connections to the default local gateway have Read access without a token. To edit over HTTP, attach a Write or Admin Bearer token. Non-loopback listeners, cloud and hybrid modes, public origins and requests with proxy headers require a Bearer token. Set `APP_MCP_REQUIRE_AUTH=1` whenever a reverse proxy fronts the gateway, including a proxy on the same host. Forwarding headers cannot establish local access. Create client tokens in the direct local Studio or use a management credential for a gateway that requires authentication.

- **Read** discovers standalone read-only tools and mixed tools with callable read actions, such as Kernel v2 publish status and the legacy game tune query. Mixed tools advertise the risk of their most consequential action, and their mutations still require the appropriate token scope. Token creation defaults an omitted scope to Read and rejects explicit values outside `read`, `write` and `admin`. Stored tokens with invalid scopes are rejected.
- **Write** adds ordinary workspace operations. Discovery excludes Admin-only tools. Mixed tools such as Publish remain visible for their allowed actions, and calls to their privileged actions are rejected.
- **Admin** also permits publishing changes, permanent Design or Motion project or comment deletion, Design source restoration, explicit Design or Game source removal or replacement, Brand Kit removal and automation batches or triggers. An existing Write token used for one of these actions needs to be replaced by an Admin token.

The legacy profile still requires a Write token for asset library listing and reads, provider inspection, and job listing and polling through its mixed tools. Read clients can use the dedicated Kernel v2 asset and job read tools and its capability discovery tool. Legacy game tune and WeChat status, as well as Asset Manage model search, are available with Read.

These scopes apply to the local gateway over HTTP in both supported protocol flows. Local stdio keeps the same tool names and operations.

#### Provision tokens for an authenticated gateway

Generate 32 random bytes as lowercase hex with `openssl rand -hex 32`, saving them to an owner-readable file outside the application checkout. Set `APP_MCP_MANAGEMENT_TOKEN_FILE` to the file path before starting the standalone gateway. For Docker, mount the file read-only and set the variable to its container path. The gateway reads the credential at startup and accepts it only on MCP token management routes. An operator can use it to list, issue or revoke client tokens. Restart after replacing the management file.

Issue a client token from the gateway host or through its configured HTTPS origin. The output contains the new client credential and should stay in a private file.

```sh
umask 077
mcp_origin=http://127.0.0.1:4173
mcp_response=$(mktemp)
{ printf 'Authorization: Bearer '; cat "$APP_MCP_MANAGEMENT_TOKEN_FILE"; } |
  curl --fail --silent --show-error --header @- \
    --header "Origin: $mcp_origin" --header 'Content-Type: application/json' \
    --data '{"label":"Remote Agent","scope":"read"}' \
    --output "$mcp_response" "$mcp_origin/motion-api/mcp/tokens"
```

Use the same management credential with `GET /motion-api/mcp/tokens` to list token metadata, or `DELETE /motion-api/mcp/tokens/<id>` to revoke a client token. Send the gateway origin header on write requests as shown above.

### Hosted OpenGame

Open **MCP · Connect Agent** in Studio to connect an external client to the hosted `/mcp` endpoint using Streamable HTTP. The public `/connect/integration` route provides connection metadata. Authorize the client in your workspace. OAuth uses `mcp:tools` for the connection, `projects:read` and `projects:write` for project access, and `assets:read` and `media:generate` for media, plus `assets:write` for local image uploads. If you connected before game access was available, authorize again to grant the project scopes. Run `tools/list` to see the tools available to your client.

| Tool | Supported actions |
| --- | --- |
| `opendesign_project_read` | `list` the game, design, or TV projects (`studio="game"`, `"design"`, or `"tv"`) you can access in this workspace or `get` one by `projectId` and read its current version/revision |
| `opendesign_project_write` | `create` an owned game, design, or TV project (`studio="game"`, `"design"`, or `"tv"`) with a title and a stable `requestId` (design accepts optional `scenario`, `templateId`, `designSystemId`; TV accepts optional `aspectRatio`, `templateId`, `prompt`, plus `update_meta`) |
| `opendesign_file_read` | `list` game or design files or `read` a UTF-8 file by relative `path`. Supply `versionId` to pin the read. |
| `opendesign_file_write` | `write` (the action may be omitted for Design only) up to 100 UTF-8 source files together as one version, up to 8 MiB per batch. For Design only, `import_asset` copies one pinned workspace asset up to 16 MiB. Supply `expectedVersionId` and a stable `requestId`. |
| `opendesign_studio_action` | Run cloud TV Studio actions (`studio="tv"`): `canvas_author` (zero-spend node/edge authoring), `stage_produce` (`dryRun=true` quote preview or human-confirmed `quoteId`), `adapt_drama`, and `interactive_story` when enabled. |
| `opendesign_verify` | Run read-only TV Studio audits (`studio="tv"`, `verifier="canvas_audit"` or `"interactive_audit"`) before paid production. |
| `opendesign_present` | Use `studio="game"` or `"design"`, `target="share"`, and `projectId` to manage a public link. Supply `versionId` only for `action="publish"`. The other actions are `status`, `stop`, and `resume`. |
| `opendesign_catalog` | Read-only `list`, `search`, or `get` for `kind="templates"`, `studio="motion"`, `category="social-viral"`. External clients receive public template metadata only (`recipeAccess="public_only"`). |
| `openmotion_media_use` | `inspect`, `reference`, `models`, `estimate` (read-only) |
| `openmotion_assets_use` | `generate`, `jobs`, `status`, `get`, `read`, `cancel`, `retry_save`, `resume`, `prepare_upload`, `confirm_upload`, `abort_upload` |
| `get_balance_and_plans` | Read-only check of current OpenDesign plan, spendable USD balance, multimodal entitlement, and available upgrade/top-up options (`assets:read`). |
| `create_topup_checkout` | Mint a workspace-bound 15-minute signed checkout shortlink and localized USD billing card for plan upgrade or pay-as-you-go top-up (`assets:read`). |

To check a price before generating an image, video or audio, select a live model with `action=models`. Use the same workspace, `media:generate` permission, prompt, parameters and pinned references as `openmotion_assets_use` generation. The read-only quote needs no `requestId`, submits no job and neither charges nor reserves quota.

```text
openmotion_media_use({"action":"estimate","model":"<live-video-model-id>","modality":"video","prompt":"Sunset","parameters":{"duration":5,"resolution":"720p"}})
```

Read `model`, `modality`, `mode`, normalized `parameters`, `quantity`, `totalUsd` and optional `expiresAt` and `quoteId`. When `exact=false`, only `estimatedUsd` is available. Label it as an estimate. Final charges depend on actual provider usage. The hosted MCP client limits quotes to one output, even when the upstream model supports multiple outputs. Multi-output requests, unpinned asset IDs, non-SDR video, unsupported audio toggles and unrecognized parameters return `quote_unavailable`.

The quote accepts the following settings when supported by the selected model. The same limits apply to resolved defaults. Pin any image references by asset and version.

| Request | Quotable `parameters` |
| --- | --- |
| Image | `n=1`, `quality`, `web_search`, `thinking_level` and either `size` or the pair `aspect_ratio` and `resolution` (also accepted together under `output`) |
| Video | Positive whole seconds in `duration`, `resolution`, `ratio`, `dynamic_range="sdr"` and `generate_audio` only when the catalog explicitly sets `supports_audio_toggle=true` |
| Speech | `voice`. The prompt supplies the character count. |
| Music | Positive integer `duration` in seconds or `music_length_ms` in milliseconds |
| Sound effects | Integer `duration_seconds` from 1 to 30 |

Omit `generate_audio` when toggle support is unknown. Both explicit values require support. If a provider rejects video settings, external MCP generation stops without resubmitting different settings. Check the job with `openmotion_assets_use(action="status")` for the rejected field when available. Balance and checkout cards show general examples. Use the quote for the specific request.

Before paid generation, show the user the price and settings and wait for explicit approval. Requote and ask again if the quote expires or the settings, prompt, model or references change. On `quote_unavailable`, explain that the price is unknown and stop. Never assume generation is free. Check the model catalog before trying another quote. The client follows this approval flow. The generation API does not enforce it.

To upload a local image, ask “Upload my local cover.png to workspace Assets and return its assetId and versionId.” An editor or higher needs a writable workspace and `mcp:tools` plus `assets:write`. Existing connections keep their scopes. Authorize again for uploads. Use PNG, JPEG, static WebP or GIF (up to 120 frames), with at most 64 million pixels across all frames and 16 MiB per file. Images in team workspaces are visible to the team by default. Uploads use workspace storage and cost no generation credits.

1. Call `openmotion_assets_use` with `action=prepare_upload`, a stable `requestId`, the basename `filename`, `mimeType`, exact `sizeBytes` and lowercase hex `sha256`. Changed parameters require a new ID.
2. For `issued`, PUT raw bytes to `uploadUrl` with the returned headers within five minutes. Finish sending the body in 60 seconds. On HTTP 429, retry the same PUT before expiry. Keep the one-time authorization header private. Never forward the MCP token. If a sandbox blocks networking, ask for permission for this upload only or upload in Studio Assets. Preparing again replaces an unused credential without extending expiry.
3. For `ready`, call `confirm_upload` with `uploadId` and the original `requestId`. Repeat while queued or processing. Only `committed` returns the saved `assetId` and `versionId`. This does not edit a project. If interrupted before confirmation, call `abort_upload` with both IDs. After failure, abort or expiry, start with a fresh request ID.

Each API process can buffer four image PUTs at once (64 MiB of raw image data). HTTP 429 here signals local memory pressure before the upload ticket is claimed. The same credential remains usable until claimed or expired. Retry with backoff before expiry. This limit provides no per-user fairness or shared quota across replicas. PostgreSQL coordinates the single-use ticket across replicas.

For media generation, use a stable `requestId` for each asset. A queued job only confirms submission. Poll `openmotion_assets_use` with `action=status` and the original `jobId` before starting another batch. Check `job.state` and `job.errorCode` even when the tool call succeeds. If `error.stopBatch` is true or `error.code` or `job.errorCode` is `insufficient_balance`, pause new submissions and ask the user to check available credits. Keep tracking jobs already submitted. Do not retry automatically. If the user explicitly asks to generate again after resolving the balance issue, use a new `requestId`. Reusing the original `requestId` returns the failed job.

For [media recovery](#media-recovery), stop polling settled Cloud audio tasks. Do not call `resume` on them.

For example, ask your Agent to **make a game where I catch falling stars, save it, and open its private preview in Game Studio**. Substitute the IDs returned by earlier calls for the placeholders. Use a fresh request ID for each new creation or edit and reuse it when retrying that same request.

```text
opendesign_project_write({"studio":"game","action":"create","title":"Catch the Stars","requestId":"stars-create-1"})
opendesign_project_read({"studio":"game","action":"get","projectId":"<projectId>"})
opendesign_file_write({"studio":"game","action":"write","projectId":"<projectId>","expectedVersionId":"<currentVersionId>","requestId":"stars-edit-1","files":[{"path":"index.html","content":"<!doctype html><meta charset=utf-8><title>Catch the Stars</title><style>@keyframes fall{from{top:0}to{top:90vh}}button{position:absolute;left:50%;animation:fall 3s linear infinite;font-size:2rem}</style><p>Catch the stars! Score: <output id=score>0</output></p><button aria-label='Catch star' onclick='score.value=Number(score.value)+1;this.style.left=Math.random()*85+`vw`'>⭐</button>"}]})
```

For a preview, open the returned `studioUrl` in the user's browser. `opendesign_project_read` with `action="get"`, successful project creation, and a successful file save all return this URL. Its `/studios/game?game=<id>` route selects the owned project and shows the current saved game in the private preview on the right. If the client cannot open a browser, give the user a clickable `studioUrl`. Keep Studio open while editing. The visible project preview checks for newly delivered game versions, including when the tab regains focus. An untouched preview updates automatically. During play, use **New version ready · Refresh** when you are ready to restart. Previewing requires no share action.

To continue an existing game, use `opendesign_project_read` with `action="list"`, then `get` the selected project. List and read its files at the returned version before editing. If the write reports a conflict, get the current version again, read the affected files at that version, and merge the requested changes with the intervening edits. Submit the merged batch with the new `expectedVersionId` and a fresh `requestId`.

Saving alone does not publish a game. Publish only when the user asks to share the current saved version, for example **publish this saved version and give me a public link**. The version must include `index.html`. If the version has changed since the user selected it, read the project again and confirm which version they want to share. Anyone with the public link can play that version without signing in. Return the `url`, sharing `status`, and `versionId` from the tool. Later saves appear in Studio. The public link keeps serving the published version until the user publishes another one.

```text
opendesign_present({"studio":"game","target":"share","action":"publish","projectId":"<projectId>","versionId":"<savedVersionId>"})
```

Use `status` to check sharing. Before the first publication, `status` is `unshared` and both `url` and `versionId` are `null`. If the user asks to stop sharing, `stop` disables the public link and returns `status="stopped"`, a null `url`, and the last shared `versionId`. If they ask to share it again, `resume` restores the same link and version with `status="published"`. Studio’s private embedded preview stays available when sharing is stopped.

```text
opendesign_present({"studio":"game","target":"share","action":"status","projectId":"<projectId>"})
opendesign_present({"studio":"game","target":"share","action":"stop","projectId":"<projectId>"})
opendesign_present({"studio":"game","target":"share","action":"resume","projectId":"<projectId>"})
```

#### Use a saved image in a design

Ask your Agent to **import my selected image from Assets, use it on my Design page and open the private preview**. Authorize `assets:read` and `projects:write` in the same workspace, plus `projects:read` to inspect the page. Choose the exact `assetId` and `versionId` from the completed generation or `openmotion_assets_use(action="get")`. Read the project and its HTML before editing.

For example, import a PNG into a project with a root-level `index.html`. Replace the placeholders with the saved IDs and the current project revision.

```json
{"studio":"design","action":"import_asset","projectId":"<projectId>","expectedVersionId":"<projectVersionId>","requestId":"hero-import-1","assetId":"<assetId>","versionId":"<assetVersionId>","path":"assets/hero.png"}
```

Send this to `opendesign_file_write`. Omit `path` for an automatic filename or use a project-relative path with the original extension. The saved MIME type must match the extension. PNG, JPEG and WebP also require the matching file signature. This check does not decode the entire image. Imports over 16 MiB return `ASSET_TOO_LARGE`. Local paths and URLs are unsupported. The result contains `path` and the new project `versionId`. Insert `<img src="assets/hero.png" alt="Hero">` using that path relative to the HTML file. Save the edited HTML with `action="write"`, the returned project version as `expectedVersionId` and a fresh `requestId`. Open `studioUrl` to preview.

Use a unique request ID within each project for both text and import writes. If the result is `applied: "unknown"`, read the live project files first. A write may have reached Shelf before its version was recorded. Retry only with identical arguments. A committed import returns its original path and revision even if the source was removed, provided you still have the required permissions. On `REQUEST_ID_CONFLICT`, use a fresh ID for the changed request. On `VERSION_CONFLICT`, reread and merge before retrying. For an unavailable asset or version, verify the workspace and select an accessible saved version.

Media downloads from Assets require the authorized bearer token. Pilot uses its own turn-scoped game contract on this endpoint.

## Optional native template presentation

The thirty-nine registered domain names (four capability/asset meta-tools, eighteen video/workspace names including compatibility aliases, four `openmotion_design_*` Design Studio HTML tools, and thirteen Game Studio tools) share the same HTTP authority; `openmotion_assets_use` with its `openmotion_assets` compatibility name provides workspace assets without changing existing project calls. A phase-one stdio connection may additionally discover `openmotion_show_template_recommendations` when its client capabilities declare `extensions["io.modelcontextprotocol/ui"].mimeTypes` containing `text/html;profile=mcp-app`, the feature is enabled and the local presentation assets are valid. Do not infer this capability from a client name or protocol date. Clients without that declaration, including the installed direct CLI client, discover the thirty-nine domain names in the local `phase1` profile.

This read-only adapter extension accepts exactly three distinct `templateIds` from the seven approved IDs in `shared/onboarding-templates.ts` (the three original builtin examples and four curated catalog references), preserving their supplied order. It neither enters the shared HTTP backend nor creates/selects a project. Cards stay in a compact three-column layout, with visible complete previews muted and looping. Current installation onboarding passes `onboarding:true` after opening the right-hand library once. The maintained welcome appears above exactly three full-video cards in the persistent conversation component. Do not repeat the welcome in the final reply or keep it only in collapsed commentary. Library opening needs no detailed inventory or playback audit; audiovisual acceptance is a separate check. Ordinary calls can omit the flag and retain the same cards-only structured payload. Both modes add result `_meta.ui.resourceUri` for the negotiated immutable resource and `_meta["openai/widgetSessionId"]` for the recommendation identity; this additive binding prevents reuse of an older mounted widget. The Recreate template button uses the negotiated OpenAI `ui/message` extension with `_meta["openai/message"]: {target: "active", send: false}` to append an editable brief with the actual template title/ID; it never submits a task. Hosts without the draft extension see Copy remix prompt. When clipboard access is blocked, the card shows the exact prompt as selectable text. Only a pending append temporarily disables the buttons. Completion restores every template button and clears transient feedback; no persistent success message or composer-submission observer is used. Only a later user-submitted brief authorizes the Agent's existing workflow. The returned frozen `createArgs` remain compatible with explicitly accepted unchanged samples; customized requirements/attachments and requested HTML/MP4 delivery use their actual intent, never those sample defaults. Unknown write outcomes still require reconciliation before retrying.

The Agent always supplies `language` from the latest user request or their explicit output-language preference: `zh`, `en`, `ja`, `ko`, `fr`, `es` or `pt`. This explicit per-result language overrides host context for the welcome, descriptions, all controls/status labels and the editable composer prompt. Template names and IDs remain canonical identifiers, and previews are unchanged. Descriptions are localized at render time; canonical payload/media validation remains intact. Regional host locales (including `pt-BR` and `pt-PT`) map to the base language. Omitted `language` preserves compatibility with older callers by falling back to the host locale, then Chinese when absent; unsupported host languages fall back to English. The Agent uses English for unsupported request languages. The component does not read or classify chat messages itself.

Default installation preparation returns `prepared` with a frozen three-of-four selection and a self-contained document containing prebuilt silent renders of those editable source projects. The final reply places the welcome before the published card reference. This route needs no native discovery or external media origin. Native MCP cards retain the original reference films and use `onboarding:true` for a combined welcome/cards component; explicit original-reference document requests return `native_required`. Preparation, shell RPC and registration do not establish visible delivery or automatic activation. See the [shared onboarding contract](install-onboarding.md#installation-success-reply).

UI-capable connections list and read one immutable `ui://openmotion/template-recommendations/<contentHash>/index.html` resource. Its CSP permits Blob media and the exact public media origin `https://r.open-design.ai` for catalog video/poster elements; script/network connections remain disabled. Existing workflow and engine resources retain their original semantics. Resource identities include the browser bundle, approved media, source fingerprints and presentation metadata; an old connection keeps the old bytes after a compatible installation update. Missing/corrupt optional presentation assets disable only the extension, not the domain tools. `APP_TEMPLATE_CARDS=0` disables the presentation on new connections without changing projects or stopping exports.

Production reads a prebuilt browser bundle, three integrity-locked builtin MP4 previews and four metadata-locked catalog references. Native reference cards stream the complete original films from their existing content-addressed public CMS URLs and require network access. Reference results include `templateKind: reference` without `createArgs`; this presentation provenance does not determine editable-source availability. Cards use the same localized creation brief as the template library through `shared/template-prompts.ts`, preserving the selected title/ID without forcing a workflow. After the user submits the brief, retrieve the exact ID with `openmotion_get_template` and read `instructions` and `motionDocument`. When `hasHtmlProject` is true, use `openmotion-template-to-video` to reuse the editable source, preserving unchanged content when no customization was requested; use `openmotion-recreate` only for reference-only sources without an editable project. First-run preparation samples three distinct references from the curated pool in `shared/onboarding-templates.ts` and shares that ordered selection across presentation routes. Mounted cards never redraw on playback, return or host-context changes. It does not depend on the browser SDK package at runtime, render previews on installation, download template media or use online catalog credentials. Source packaging rejects missing or stale browser builds using the shipped build identity, and verifies the full media/source manifest and response budget before accepting an artifact. The 1.5 MiB final response budget is a build constraint, not a general host limit. Publication metadata records this optional extension separately from the seventeen domain capabilities. Native host discovery, visible presentation, actual playback and project creation require separate evidence.

## Local phase-one MCP names (39 total: 4 capability/asset meta-tools, 18 video/workspace names including compatibility aliases, 4 Design Studio tools, and 13 Game Studio tools)


| 公开 Tool | 复用来源 | 本次实现到的边界 |
| --- | --- | --- |
| openmotion_capability_discover | Unified Capability Center (`shared/capability-registry.ts` + `gateway/capability-center.ts`) | Shared GUI/MCP capability menu (`list`), dynamic control & reference schema (`describe`), provider entitlement/handoff (`providers`) and raw model discovery (`models`) |
| openmotion_capability_run | Unified Capability Center, Model Gateway, Transcription & Script executors | Capability-first execution (`capabilityId`, with raw `model` fallback), hot-swappable model/service/script routing, idempotent `requestId`, and `capabilityId`/`capabilityOptions` provenance recorded on Workspace Assets |
| openmotion_job_manage | Shared Model Gateway job queue | Unified `list/status/cancel/retry_save/resume` across Workspace Asset and project media jobs without regenerating paid requests |
| openmotion_asset_manage | Workspace Asset Library & Brand Kits | `list/get/read/import/update/import_to_project/brand_kit/present_asset/browse_models/search_models/acquire_model`. Browse or search free game assets by dimension and query, paginate with the returned cursor, or acquire a downloadable item into the selected conversation. [Catalog usage](assets.md#finding-free-game-assets). To present a file or version, supply `conversationId` and a relative `path` or pinned `assetId` and `versionId`. For a specific GLB clip, pass its exact name in `animation`. |
| openmotion_manage_project | Shared project management and review services | Manage local projects and revision-guarded time/element review comments |
| openmotion_project_archive | Shared project archive service | Export selected/all projects and import ZIP copies with bounded validation and request deduplication; see [Project archives](project-archives.md) |
| openmotion_assets_use | Workspace assets, Brand Kits and Model Gateway | Style-only Brand Kit commands, list/get, bounded media read, upload, generate/jobs/status/cancel/retry_save, rename/trash/restore, immutable versions/references and explicit version import into projects; see [Assets](assets.md) |
| openmotion_assets | Compatibility name | The original operations plus save-only recovery, shared records and request identities |
| openmotion_media_use | Shared Model Gateway | Discovery and references for new assets_use generation; project-direct generate (optional project referenceAsset; audio mode follows the selected model)/status/cancel retained for compatibility with dedicated media adapters, OpenDesign account models and registered compatible image/speech APIs; service-owned keys, explicit project, stable request ID, automatic local asset-library saving and original project paths, save-only recovery; does not edit the composition |
| openmotion_list_templates | Repository, hosted CDN or configured CMS catalog | No query arguments; returns source, a local JSONL index, count and catalog version for local search |
| openmotion_get_template | Same repository/hosted/CMS reader | Exact ID; repository entries return local instructions, motionDocument content and absolute localSource paths |
| openmotion_list_skills | Repository library/skills or hosted main catalog | No arguments; returns a local JSONL Skill index, total and skillVersion |
| openmotion_get_skill | Same repository/hosted reader | Exact skillId; returns SKILL.md, file inventory and localSource paths or hash-verified objects |
| openmotion_create_project | 项目目录、空白工程、模板复制、会话归属 | 新建独立载体、保存需求/来源、返回初始内容版本；宿主 Agent 制作影片 |
| openmotion_open_preview | 原预览、项目选择、原生 lint | 打开指定已有工程；仅明确绑定的 OpenMotion 会话可省 projectId；返回真实 URL |
| openmotion_import_assets | 素材目录、FFprobe/FFmpeg | 实际本机媒体批量持久化、逐项结果、稳定素材 ID、去重；不自动排入时间线 |
| openmotion_get_project | 项目目录与原生文件读取、导出记录 | 项目分页5条、显式工程详情、分段文本读取、当前版本、具名导出任务状态 |
| openmotion_edit_project | 原写文件职责、Studio 原生 history | 双重版本校验；文本批量保存及需求一起写入；失败恢复保护；通知原生文件监听 |
| openmotion_export_request | 原 request/get/verify export、原生渲染器 | 冻结工程版本和本地素材、后台 MP4、自动 lint/规格/完整解码校验；同请求找回任务 |
| openmotion_list_versions | Studio history/checkpoint | 内容快照、稳定 ID/vN、来源/摘要、可恢复标记；每页5条，不限制只留5条 |
| openmotion_restore_version | Studio history 与保留的媒体内容 | 旧快照恢复成新版本；保留后续历史；历史资源缺失或并发冲突时拒绝覆盖 |
| openmotion_export_cancel | 现有导出队列、进程生命周期 | 指定项目/任务；排队取消、运行中 cancelling、进程退出后 cancelled；完成竞态保持 completed |

## WebMCP access from Studio

For constant-speed video/audio edits, read the current source with `openmotion_get_project`, then save rate and timing together with `openmotion_edit_project` using fresh revision/version IDs. For example, a 15-second selected source range at 1x occupies 7.5 seconds at 2x; preserve its source in-point. Include linked members and any intended main-track ripple changes in the same file batch, respect locks and available gaps, and verify the resulting timeline. Native source saving does not automatically derive duration from `data-playback-rate`. Studio's media inspector applies these changes through one native undo transaction; preview transport speed and variable-rate automation are separate controls.

Studio registers five `openmotion_studio_*` tools for observation and navigation: `openmotion_studio_look`, `openmotion_studio_select`, `openmotion_studio_seek`, `openmotion_studio_frame` and `openmotion_studio_inspect`. Selection and seeking change editor state, not project source. Video content changes use `openmotion_get_project` followed by `openmotion_edit_project`, which saves native source files with revision/version checks. The seven content-writing editor tools (`set_text`, `set_style`, `transform`, `add_animation`, `update_animation`, `add_keyframe` and `delete_animation`) are not registered or callable through WebMCP. Studio's manual editing handlers remain available. The `can` flags returned by observation tools describe manual editor capabilities, not additional WebMCP tools. Old `studio_*` names are not aliases. Refresh the page and rediscover its tools after upgrading.

While Studio is open, its Motion host registers the same twenty-seven registered domain `openmotion_*` tools using the shared definitions, for thirty-two page tools in total. Browser Agents can discover and call them through WebMCP. Native WebMCP is preferred, with the existing Studio fallback for browsers without it. The `agentToolsEnabled` preference controls both sets and takes effect after reloading Studio. Closing or navigating away unregisters the page tools. Ordinary MCP discovery, resources and negotiated MCP App presentation are unchanged.

WebMCP calls forward to the existing same-origin `/motion-api/phase1/call` service. Names, input schemas and successful existing service payloads are preserved; the new asset read action returns native content blocks plus metadata-only structuredContent, including request deduplication, explicit project/session binding, revision/version checks and export job identities. The adapter does not infer the target from the globally active project. Import `sourcePath` and template `indexPath`/`localSource` retain their host-filesystem meaning; browser-only clients need host file access for those paths. The asset library accepts user-selected image/video/audio uploads through its bounded same-origin endpoint; MCP imports still require real host file paths. No arbitrary filesystem reader or private service credential is exposed to the page.

Failures resolve with `{isError:true,error:{code,message,applied}}`, because rejected WebMCP callbacks can lose their error messages. Local validation and cancellation before dispatch report `applied=false`; a lost reply or cancellation after dispatch reports `applied="unknown"`. Cancellation does not roll back a committed edit or cancel a queued render; use `openmotion_export_cancel` for the named export. No automatic retry is performed: inspect the project/history or original job, and retain the original request ID when recovering an uncertain mutation. Browser/Agent permission and real end-to-end acceptance remain separate from page registration.


The shared WebMCP registrar measures all thirty-two page tools through the existing Studio tracking transport. `webmcp_tool_started` and `webmcp_tool_finished` correlate one invocation by `call_id`, with the public `tool_name`, `transport=webmcp`, observed outcome and elapsed milliseconds. `webmcp_registration_result` measures each attempted registration, including refusal and cleanup cancellation. Collection remains asynchronous and respects existing privacy settings and Do Not Track; analytics failures never retry a tool or replace its result. Reporting allows closed action and target dimensions, normalized error codes and schema-declared validation fields. Raw arguments, returned content, handles, paths and error messages are excluded. These browser events measure the callback separately from stdio MCP and domain-operation results; a failed or cancelled invocation does not establish whether a mutation was applied or rolled back. See [tracking coverage and limits](../tracking/README.md#implemented-signals-and-limits).

## Video artifact completion

Once the requested video artifact is complete, call `openmotion_open_preview({action:"complete_generation",projectId,workId,requestId,expectedRevision,expectedVersionId})` immediately, including background work. This independently validates the current native video artifact and records its first completion. It performs no save, preview opening or export. Use the current identities from `openmotion_get_project` after direct filesystem authoring. Intermediate source changes and metadata-only edits do not establish completion.

Each generation round has one `workId` within its `projectId`. Begin returns that ID before authoring. Completion requires an authored video content change from the initial version, a positive native duration, successful native lint and matching version identities. The completion action keeps the editor closed and records no save operation. Repeated request IDs return the same result. Repeated completion declarations retain the first completion time. Export-only rounds use `generation:false`.

The `work_generation_stage` event follows started, generated, edited and exported observations. Studio manual content edits count after completion. Metadata renames, failed edits and Agent writes are excluded from the editing conversion. Studio exports bind the work at request time and record success from the backend render receipt even after the browser closes. MCP export jobs retain their explicit work identity.

## 共用约束

- projectId 是作品身份；sessionId 是 OpenMotion 内部会话，不能把宿主聊天 ID 自动当成它。Project writes require explicit project identity; workspace asset operations use asset/version identity and need no project until import_to_project.新 MCP 客户端未绑定时，默认预览报 PROJECT_NOT_BOUND，不猜全局最近工程。
- versionId 是历史身份；versionNumber 显示 vN；revision 是内容哈希。恢复后哈希可与旧版相同，版本身份仍是新的。GUI 的已保存改动也进入原生历史。
- 有副作用的保存使用稳定 requestId。同 ID 同输入找回原结果（导出/取消同时刷新同一任务状态）；异输入报 REQUEST_ID_CONFLICT。修正失败输入时使用新 ID。对进程中断但无法确认结果的请求返回 REQUEST_STATE_UNKNOWN，不自动重复写入。
- 编辑/恢复以 Studio 原生独占窗口协调 GUI 写入，暂存文件和恢复日志保护整批写入。进程重启先恢复未完成写入；发现外部第三种内容报 RECOVERY_CONFLICT 并保留副本。普通文件系统的多文件提交不等于断电级数据库事务；macOS共享后台持有系统所有权锁后才回收旧私有锁；独立旧服务的workspace.lock仍明确阻塞，不能自动强删。
- 素材成功项与索引作为一次项目保存；无效素材逐项失败并保留有效项。不覆盖已导入资源。At most 500 MB (500000000 bytes) per file and 100 items per call; local absolute paths only, not a cloud attachment upload protocol. Studio enforces the same decimal byte threshold for the entire multipart request, including form overhead, so a batch may need separate uploads. 500.5 MB (500500000 bytes) is rejected; sizes are never rounded down.
- 源码最多100个文本文件、总计8 MiB；可仅更新 requirements；分段读取上限2 MiB/次，offset 是 UTF-8 字节边界。HTTP JSON 请求另受9 MiB传输体积限制。只允许项目内白名单路径，拒绝符号链接、越界及保留元数据路径。
- 错误通过 MCP isError 和 error.code/message/applied 返回原因；来源读取/版本/路径/媒体/任务错误不返回空成功。无法确认写入或丢失回复时，先读取项目/历史/原任务，不盲目重试。服务错误的 applied=unknown 表示无法替调用方推断是否生效。
- 技术验证、视觉/声音/播放审阅和用户采用分开。record_review 只保存所声明的真实依据，verifiedUserAdoption 固定为 false，不证明用户实际采用。

## 各 Tool 的输入、返回与失败边界

### openmotion_manage_project

`action=comments` exposes `operation=list|create|update|delete` for local review records. See [Video review comments](#video-review-comments) for time/element anchors, revision guards, retries and the shared Studio/Agent workflow.

Every action requires an explicit `projectId`. `info` returns the persisted `title`, absolute project `path` and server `platform`; clients can copy that path to their own clipboard. `rename` requires `title`, `expectedTitle` from info and a stable `requestId`. A changed title returns `PROJECT_NAME_CONFLICT`; a reused request with different inputs returns `REQUEST_ID_CONFLICT`. Renaming clears the built-in localized title without moving the directory or changing source versions.

`duplicate` requires a stable `requestId` and accepts `title` and `expectedRevision`. It snapshots the source through the archive service, validates the same portable files and creates new project/session identities without selecting them. Repeating the request returns the same copy. Archive limits and exclusions apply; conversations, versions and renders are not duplicated. `reveal` opens the managed directory in the server machine's Finder, File Explorer or Linux file manager. It accepts no caller-supplied paths or shell commands; unavailable directories and launch failures return explicit errors. Studio and MCP call the same domain service.

List trashed projects with `openmotion_get_project({ trashed: true })`. Use `trash`, `restore` and `delete` with explicit project IDs and stable request IDs. Trash is reversible; delete requires the project to already be in Trash and removes its managed project folder and catalog entry. The result identifies the remaining active project. The service preserves at least one available project and replays confirmed operations without deleting twice. Studio composes these operations for checked rows and confirms permanent deletion.

### openmotion_project_archive

`action=export` accepts `projectIds` or `all=true`, a stable `requestId`, and optional `expectedRevisions`. The result includes `archiveId`, absolute `archivePath`, `downloadUrl`, `filename`, `bytes`, `sha256` and source project revisions. Export-all excludes Trash and skips an uninitialized built-in welcome project, reporting `skippedProjectIds`. Export requires saved source and validates the finished ZIP with the import rules before returning it; it does not render a video.

`action=import` accepts an absolute local ZIP `sourcePath` and stable `requestId`. It validates all projects before registration and returns new project/session identities without selecting them. Repeating the same request returns the same copies; reusing the ID with different bytes fails. OpenMotion packages and one native HyperFrames folder are supported. See [the format, exclusions and limits](project-archives.md). Browser uploads and MCP call the same implementation; the browser supplies file bytes through the upload adapter. Current host stdio configuration is unchanged.

### openmotion_assets_use / openmotion_assets

The preferred `openmotion_assets_use` and compatible `openmotion_assets` names share the same protocol-1 asset service, which manages a workspace library independently of projects. The preferred tool actions are `list`, `get`, `import`, `update`, `generate`, `jobs`, `status`, `cancel`, `retry_save`, `import_to_project` and `read`, plus `brand_kit` for the shared Brand Kit library; the compatibility name retains the original operations and also supports save-only recovery. `get` remains metadata-only. `read` accepts either an explicit `assetId`/`versionId` (single image preview, timestamped video frames, or audio excerpt) or `items` (1–12 pinned image versions composited into one contact-sheet PNG), with optional `maxEdge` (`128–1024`, default `1024`) for image/video/contact-sheet previews; see [read limits](assets.md#reading-a-fixed-version). Import and generation use stable request IDs. Versions preserve bytes, hashes, prompt/model/parameters and pinned references; changing the current version does not rewrite historical files. Trash is reversible. Project import requires explicit projectId and versionId and reuses the ordinary project import/history transaction. Model support and costs remain gateway-owned; image models that report supportsImageReference edit with up to their maxInputImages references (one for local Codex and OpenDesign account models; OpenDesign Cloud models publish their own maximum), and Cloud video models that report maxInputImages take one first-frame reference. See [asset architecture and limits](assets.md).

With `action=brand_kit`, supply a nested `brandKit` command. This is the Studio Brand Kit library, not the template catalogue. It supports official discovery/import, website extraction with a stable request ID, status, cancellation, revision-checked edits and a style-only package handoff. See [Brand Kits through MCP](brand-kits.md#agent-access-through-mcp).

With `action=scenario`, supply a nested `scenario` command (`catalog`, `list`, `get`, `create`, `update_run`, `update_brief`, `update_step`, `add_pool`, `update_pool`, `remove_pool`, `add_iteration`, `generate`, `sync`, `cancel`, `promote`, `create_page`, `embed_image`, `link_design`, `create_motion`, `link_motion`, `export`). Runs orchestrate **Workflows** (Topic, Campaign and Role workflows under `<data>/scenarios/`) and store pinned workspace asset, Design Studio and Motion project references rather than copying bytes. In Studio's **Agent mode** (`?mode=agent`), **Copy for Agent** packages compact run metadata, attached **Assets**, and step-grouped Skill references (`library:*` via `openmotion_get_skill` and `resource:*` via MCP `resources/read`) so external Agents load the right Skills cleanly without repeating long inline prose. Mutating commands require `runId`, `expectedRevision` and a stable `requestId`; `generate` reuses the shared asset-generation path and `sync` polls existing jobs without resubmitting paid work; `add_pool` accepts `recordIteration=true` and `note` to save Agent-refined workspace assets back into both workflow **Assets** and step version history atomically; `export` produces a validated ZIP bundle (all deliverables or filtered by `poolItemIds` / `stepIds`) downloadable through `GET /motion-api/scenarios/bundles/:id/file`. This adds no new registered MCP tool name (the twenty-three core domain names / forty-one public Phase 1 names are unchanged). See [Scenario workflows](scenario-workflows.md).

### openmotion_list_templates / openmotion_get_template / openmotion_list_skills / openmotion_get_skill

List has no arguments and returns source, indexPath, total and catalogVersion. Search the local JSONL index; repository rows include localSource paths. Get requires templateId and reads the selected template's instructions. Repository mode also returns motionDocument={path,content} and localSource paths for metadata, guide, manifest and examples, without requiring an editor/backend or CMS request; hosted catalog entries return motionDocument without localSource paths, and built-in examples stay answerable without a catalog request. Source checkouts default to repository; NPM distributions without catalog files default to the latest hosted `main` catalog, while explicit CMS mode retains publication caching. See [startup and source selection](template-repository.md#run-from-a-local-clone). Guidance-only entries return workflowGuide `recreate`: openmotion-recreate rebuilds them from their guidance package and linked reference video; direct projectType=template copying still requires actual editable project files.


Library Skills have their own tools. `openmotion_list_skills` takes no arguments and returns `indexPath` (local JSONL, one row per Skill with `skillId`, title, description, tags and optional repository/license/localSource), `total` and `skillVersion`; it covers every Skill in `library/skills`, installed in the host or not. Search the file, then call `openmotion_get_skill(skillId)`: it returns the complete `SKILL.md` in `instructions` and `motionDocument.content`, plus a relative file inventory (including references, scripts and assets). Repository mode includes an absolute `localSource` directory. Hosted/npm mode reads embedded instructions and inventory from the published main catalog without claiming local files exist; `objects` lists every supporting file with its path, bytes and SHA-256 and a URL in the same content-addressed object store as template sources, so the Agent downloads and verifies only what SKILL.md references. CMS mode returns no Skills. Skills installed in the host Agent keep working through the host without these tools.

Follow `SKILL.md` and use existing tools such as `openmotion_create_project(projectType="natural_language")` when needed. Skills are not editable template projects: template indexes do not list them, and `openmotion_get_template`, template creation and `openmotion_apply_template` reject Skill IDs with a pointer to `openmotion_get_skill`. Studio template galleries, website/plugin template lists and onboarding recommendations remain template-only.

### When Agents call the Skill tools

The MCP `initialize` instructions and the `openmotion_list_skills` description carry the same timing rule (`skillDiscoveryGuide` in `shared/workflow-entry.js`):

- **Call it** when the user asks which Skill, technique or recipe fits a video (for example de-AI copy, long-to-short clips, a growth teardown, a product launch or a holiday sale), asks to see or recommend Skills, or describes a recurring video format before an approach is chosen. This last case is deliberately more proactive than template browsing, which only recommends when asked.
- **Recommend, then wait**: search the index by scenario and usually offer two or three Skills (one if only one fits; never pad), each with its title and a one-line reason (the `skillId` stays with the Agent for its `openmotion_get_skill` call and is not shown to the user); the user chooses unless they asked the Agent to proceed. Then read the choice with `openmotion_get_skill` and follow its SKILL.md.
- **Installed Skills first**: Skills already installed in the host stay the first choice and need no listing.
- **No side effects**: listing, recommending or reading a Skill does not authorize project creation, downloads or export.


### openmotion_create_project

必填 requestId、projectType、title、requirements；可选 sessionId 归入已有会话。projectType 为 natural_language/template/reference_video。template 必须给实际可复制的 builtin 或 Prism templateId；reference_video 必须给已知目录 referenceVideoId 或 HTTP(S) referenceUrl。

返回 projectId、sessionId、project（directory、html、files）、revision、version、currentVersionId/currentVersionNumber、需求/来源、previewUrl，以及 creationComplete=true、filmComplete=false。参考只记录来源，不在创建时假装看片或生成成片；外部 URL 可达性/内容由宿主实际检查。输入不符、模板不可复制或 ID 不存在时明确失败，保留旧项目。

### openmotion_open_preview

Studio frame inspection uses this same project preview entry. While paused, hover over the timeline ruler or clips for a silent, temporary frame preview, then click the ruler to seek. Leaving or resuming playback closes it. Loading failure can be retried by leaving and hovering again. This interaction does not edit project source or require a model/export; hover state is client presentation, not a persisted MCP operation.

For user-facing catalog browsing, comparison or recommendation, prepare `target=templates` and complete its host page handoff in the same turn unless the user requested text-only/no opening. Recommendations do not authorize creation. Use the shared [browsing policy](../skills/openmotion-video/references/shared/templates.md#browsing-and-recommendations); background directory queries retain their read-only behavior. Verify actual native panel visibility and library content, retry failed presentation once, and report persistent display failures separately from unavailable host capability. Do not count a prepared URL or queued acknowledgment as display success.

`target=templates` opens the editor template library without a project/session binding, native project initialization, lint, template-source download or active-project switch. It accepts only action=open (or omitted), embedded and presentation; project, session, revision and review/display fields are rejected. The result contains target, previewUrl, projectCreated=false and a page previewHandoff without revision/version. The host presents and observes this page; project record_display receipts do not apply. Studio creates an independent project only after the user selects an editable template's Open and edit action. Template details and playback alone do not create projects.

Default action=open accepts an explicit projectId or bound sessionId, optional embedded, presentation, expectedRevision and expectedVersionId. When supplied, both identities are checked before and after lint/open. The only compatible change during opening is the immediate next content version whose complete file inventory exactly matches the pinned engine's deterministic editor-ID stamping of the checked source. The result and previewHandoff then identify that new current version. Other source changes, extra versions and same-content restores remain conflicts. The result includes previewHandoff, previewUrl, preflight, selectionSource and openedByHost=false; the host must present the existing project. No project is created implicitly.

Preview and export preflight use the same pinned native `host:"studio"` lint policy as the editor. Structural errors return `PROJECT_VALIDATION_FAILED` before preview opening, or a failed export before rendering, with native code/file/location/fix hints. Warnings do not fail the check. See the [shared lint command](hyperframes.md).

The handoff preserves the current chat by default (presentation=foreground): reuse its native Tab and queue while inactive. On return, resolve the latest project version without replaying the queued version. Codex actions include a calling-chat-only visibilitySync and bounded observation instructions; queued alone is neither confirmation nor proof that the calling chat is inactive. First delivery follows the same checks as continued edits. A separate hidden automation tab, markDeliverable or completed MP4 export does not satisfy editor delivery. Retry a missing native tab presentation once, then report the display gap. Only an explicit presentation=now request allows switching back for this turn; background skips presentation. See the shared [continuing-edit workflow](../skills/openmotion-video/references/shared/native.md#continuing-edits).

action=record_display requires projectId, requestId and display={revision,versionId,previewUrl,visibility,contentVerified,evidence}; optional hostStatus and hostTabId retain the acknowledgment and actual native providerTabId independently. Only visible plus inspected latest content returns confirmed. Hidden/queued/unavailable or unverified content remains pending. visibility=queued explicitly reports host-confirmed inactive-chat deferral and returns wait_for_calling_chat; hostStatus=queued with visibility=hidden/unavailable retains present_preview recovery rather than assuming inactivity. Reject foreign project/session/origin URLs and stale revision/version identities, including same-hash restores and retries. Records are host_reported; openmotion_get_project.previewDisplay exposes isCurrentVersion and liveVisibilityVerified=false, never a live visibility claim.

openmotion_edit_project and openmotion_restore_version accept the same optional presentation and return a fresh version-bound previewHandoff after each save or replay. The host owns persistent background preferences; show-now permission does not persist. Stored native Tab IDs are reuse hints that must be validated against the current host inventory. A host queue can open on return without another model turn; absent a new observation the service receipt stays pending.

可选 action=record_review，须 projectId、requestId、review，记录已观察对象/versionId/结论/依据/来源与可选时间范围，不修改源码。

### Curated font resources

`resources/read openmotion://fonts/index` returns a compact 40-family index; the returned `openmotion://fonts/<id>` URIs expose only the requested metadata and the installed preparation command. The command downloads size/hash-pinned upstream font bytes and license into a user cache, never a project. Existing `openmotion_import_assets` then persists chosen local files through its normal version transaction. Catalog metadata ships with the Skills; the full font collection does not.

### openmotion_import_assets

必填 projectId、requestId、items；每项 itemId、sourcePath，可选 name。Font items may also provide an absolute licensePath (UTF-8 text, at most 128 KiB) that sits in the same directory as the font file; a licence anywhere else fails that item with FONT_LICENSE_NOT_BESIDE_FONT. It is copied with the font in the same version.支持探测并首帧解码的 PNG/JPEG/WebP/GIF、MP4/WebM 及 WAV/MP3/OGG/FLAC/AAC/M4A。格式以实际媒体流/容器为准。TTF/OTF/TTC/WOFF/WOFF2 font files are parsed through the existing font metadata reader, without FFmpeg for font-only batches. They return actual family/weight/style, project-relative fontFaceCss and optional license path/hash. Collections select the nearest upright regular face; choose a standalone or variable resource for an explicit weight. SVG/PDF and arbitrary URL downloads remain outside this Tool.

返回 status=completed/partial/failed、items 中的素材 ID、相对 path、MIME、大小、SHA256、实际可得规格或单项错误，以及发生保存时的新版本。相同 itemId/输入复用现有素材；同 itemId 改输入冲突；纠正失败项使用新 requestId。导入不自动替换元素或放进时间线。

### openmotion_get_project

无 projectId：当前数据目录中按 createdAt 倒序列项目，每页5条，nextCursor 翻页，可按 sessionId 限定；旧项目无创建时间返回 null。不选择/创建 GUI 项目。

有 projectId：返回工程原生目录、入口源码/文件清单、需求/来源、assets、revision、当前版本、所属 sessionId、导出及审阅记录。读取会 flush 已保存原生历史的 metadata，不修改源文件。file={path,offset?,length?} 分段读文本；expectedRevision 可固定读取快照；exportJobId 查指定历史导出。导出结果包含真实状态/阶段、错误和校验；完成后才有 path/downloadUrl。错误项目、版本冲突或不属于该项目的任务明确失败。

**Read a single cloud file.** In Studio, open **MCP · Connect Agent → Read one project file → Copy an example**. A reader needs access to the project. Omit `file.atFileVersion` to start at the current file, or supply `file.atProjectVersion` to select a saved project version. Reuse the exact returned version token, including its quotes, on later pages. Here the first page has 4,096 UTF-16 code units when truncated. Use the returned `file.nextOffset` on each subsequent call. Editable text files have a 16 MiB limit. For incremental reads, the server produces a complete baseline before the chain would exceed 32 patches or 256 KiB of patch data. Downloads also support binary files.

```text
openmotion_get_project({"projectId":"<projectId>","file":{"path":"index.html","mode":"read","length":4096}})
openmotion_get_project({"projectId":"<projectId>","file":{"path":"index.html","mode":"read","atFileVersion":"<first page fileVersion>","offset":4096,"length":4096}})
openmotion_get_project({"projectId":"<projectId>","file":{"path":"index.html","mode":"sync","fromFileVersion":"<local fileVersion>"}})
openmotion_get_project({"projectId":"<projectId>","file":{"path":"index.html","mode":"download","atFileVersion":"<target fileVersion>"}})
```

For sync, use the complete local bytes of the same path and version. When `file.baseline` is present, start from its downloaded bytes. Apply `file.patches` in order, matching each `from` and `to` token. An empty patch list with a baseline means the baseline already contains the target version. To renew an expired download, request `mode=download` for the same project, path and target `atFileVersion`. This also retrieves the full target if a baseline link expires mid-sync. Use download for binary files.

### openmotion_edit_project

必填 projectId、requestId、expectedRevision、expectedVersionId、files=[{path,content}]；可选 requirements、summary。只保存宿主已生成的文本，不启动第二个创作 Agent。requirements 存在工程受版本管理的元数据中，与文件一起提交。

返回 projectId、version、revision、changed、changedFiles、previewSync。无内容变化返回 changed=false，不造空版本。Studio 已打开时返回 file_watcher_notified，这不是已观测到每个画面刷新完成的证明。路径/类型/体积/并发失败时拒绝或回滚整批；恢复冲突保留现场并阻塞覆盖。

For the hosted edit service, move a clip using its composition path and `data-hf-id`. Read the current project revision and version before submitting the edit.

```text
openmotion_edit_project({"projectId":"<projectId>","expectedRevision":"<revision>","expectedVersionId":"<currentVersionId>","requestId":"<unique-request-id>","edit":{"kind":"moveClip","compositionPath":"index.html","hfId":"<data-hf-id>","start":5}})
```

### openmotion_export_request

Failed MCP jobs may return `lintFindings` beside `error` when queried by `projectId` and `exportJobId`. Failed preflight uses existing Studio findings. After a nonzero render exit, the worker inspects the selected snapshot entry using the native CLI lint policy. Findings guide guarded edits and one retry. See [recovery](../skills/openmotion-video/references/shared/verification.md#recover-a-failed-mcp-render).

默认 action=request，必填 projectId、requestId、expectedRevision、versionId，可选 audio=required/silent/optional。仅允许导出当前经双重校验的版本；先恢复历史版本，再导出它。局部文件冻结成私有快照，外部 URL 仍是外部依赖。

返回原 job（id/projectId/versionId/revision/expected/state/stage 等）和自动技术校验说明。用 openmotion_get_project 的 exportJobId 追踪。只输出 MP4；自动执行 lint、原生 render、FFprobe 规格、视频/音频全解码和代表时间点 seek。检查失败返回 failed，不把渲染退出0当成功。队列一期同数据目录只允许一个待执行/运行中的导出。

action=record_review 要求 projectId/requestId/jobId/review；只能对本项目已完成任务及其 versionId 记录依据，不重新渲染。

云端：每个完成的 Motion 导出自动存入工作区素材库，成为来源为 `render` 的资产版本，记录来源工程和导出时冻结的工程版本，并由后台队列在约 1 小时窗口内自动错峰重试；`get_project` 的 `exportJobId` 返回 `job.archive`（`state`、`assetId`、`versionId`）。手动补存仅作为低频界面能力保留在 Studio 导出列表，不作为 Agent 动作暴露；复用已入库成片时通过 `openmotion_import_assets` 的 `source.kind=library_asset`（或云端 Pilot 的 `opendesign_asset_write(action="import")`）导入任意 Motion 工程。本地安装不提供自动入库。

### openmotion_list_versions

必填 projectId，可选 cursor。返回 currentVersionId/currentVersionNumber、versions、pageSize=5、hasMore、nextCursor。每条有 versionId、versionNumber、createdAt、source、summary、revision、restorable/unavailableFiles；filePaths 是完整文件路径清单，不等同精确逐行 diff。首次读取建立现有工程基线；仅实际内容变化产生后续 vN。

Availability is checked against the current native and retained blob contents, including SHA-256 verification. Missing, unreadable or corrupt files set `restorable=false` and appear in `unavailableFiles` by project-relative path. Restoring the original blob bytes makes the version available again; capture-time flags are not authoritative.

### openmotion_restore_version

必填 projectId、requestId、versionId（目标）、expectedRevision、expectedVersionId（当前）。校验目标属于该项目及历史资源完整，再恢复原生源文件、样式、时间/效果数据及媒体为新内容版本。v5→v3 得到 v6；v4/v5 仍可查/恢复。目标本就等同当前内容时 changed=false。

返回 version/revision、restoredFromVersionId、changed、previewSync。完整媒体恢复保证适用于本Tool，Studio自身GUI历史恢复仍沿用原生行为。不自动混合两个版本，不替换/删除已有导出成片；缺资源、并发改变或恢复冲突时明确报错。

Restore repeats the availability check and verifies staged files before changing the project. Unavailable resources return `VERSION_NOT_RESTORABLE` with the affected paths and `applied=false`; current source files, revision/version identity and asset index remain unchanged. A successful list response cannot guarantee that files will remain available until a later restore.

The open editor also shows these restore refusals through its shared dismissible error toast, including the affected paths and unchanged-project message. Existing project-status polling delivers the latest failure only to that project; each request is shown once per editor mount. This transient notice is cleared from server status after a successful restore or backend restart. Native history panel action errors use the same toast component; native restoration semantics are unchanged.

### openmotion_export_cancel

必填 projectId、requestId、jobId。只能操作项目自己的任务；返回 job 最新状态。pending 直接 cancelled；running 先 cancelling，发出停止信号并在执行进程退出后 cancelled。执行器被异常杀死/超时返回 failed，不谎报取消成功。completed 保持 completed，历史视频保留。宿主停止对话不自动调用本 Tool。

## 注册、构建与兼容

- shared/mcp-profiles.json 定义各配置的公开工具清单，shared/mcp-release.json 默认 phase1；mcpRegistry 同时控制发现与调用，禁止运行时环境变量扩大列表。新增/缺失实现由构建完整性检查拦截。
- npm run package:phase1 构建 Studio 并生成 dist/openmotion-<version>-phase1.zip(版本取自 .codex-plugin/plugin.json,DEV 模板环境再带 -dev 后缀)；npm run package:plugin 默认也沿用 phase1。该插件 ZIP 不带原生 Node/浏览器/FFmpeg：使用支持的本机 Node、首次安装锁定依赖，FFmpeg/ffprobe 需本机可用。
- 四宿主薄适配器从同一运行时导出，scope.json 记录 profile，复制上述5个创作入口及支撑 Skill `openmotion-media`；不另维护 allowlist。数据目录放在 runtime/插件缓存之外。资源指导通过本地文件或 resources/list、resources/read 取得，不另增加 workflow Tool。
- 完整原生测试包的 build <target> <beta-version> [phase1|legacy] 使用同表检查并写 release.json；本次不声称重新制作/验收各平台原生安装包。
- Internal compatibility handlers and explicit legacy development builds remain separate; hidden calls return MCP_TOOL_NOT_EXPOSED in phase-one packages. Existing supported phase-one calls continue across compatible updates. Newly added Tools, changed discovery metadata and Skills require host refresh before use.

### Phase-one API compatibility

`shared/phase1-tools.ts` defines API protocol 1 and the available Tool names. Both editor and preview health advertise these capabilities. A phase-one stdio adapter can forward to another version/build only when the backend explicitly supports the same API protocol and requested Tool; the backend validates the complete input again before execution. Release channels do not impose an additional tracking-policy compatibility gate. DEV packages retain their separate data directories and template routing. Service, workspace, instance and authority protocol checks still apply. Internal legacy calls retain exact version/build checks.

Protocol 1 preserves existing request/response shapes and semantics. New Tools and optional fields are additive; incompatible required fields, removed fields or changed semantics must increment the protocol. A supported older connection keeps its project binding, stable request IDs and existing export queries through a compatible plugin or backend replacement without another MCP initialization. Running exports stay with the live authority; recovery does not terminate it or replay an uncertain mutation. An already-closed host transport and an incompatible protocol cannot be repaired by this negotiation.

## 开发顺序与放行

先明确项目/版本，再导入/保存、打开预览、按实际范围导出和审阅。源码、本地运行、ZIP协议检查、完整平台/宿主和业务验收分别记录。

## 尚需对齐的产品口径

本次采用：P0 自然语言“创建”是工程载体+需求，影片仍由宿主制作；项目排序用创建时间；当前会话须显式绑定；历史5条是分页；媒体不自动清理。容量/清理、云附件传输、远程认证、四宿主完整模型任务体验及 Windows/macOS 安装验收后续单独推进。

## 原九工具版本的历史验证范围

已通过本地一期业务检查和真实运行闭环：创建/分页/请求去重、保存与 UTF-8 读取、v5→v3→v6、跨重启保留历史/媒体、失败与中断恢复保护、排队取消；真实 Studio 的原生历史、MCP 绑定与保存、运行中取消、320×180/10fps MP4 的自动技术验证。

合入最新主干后，后端完整回归124项通过；另含真实多MCP连接的项目隔离、并发冲突与断开续用；Studio类型检查通过，单元/DOM测试8098项通过，保留原有1个跳过文件/16项todo；check和后端类型检查通过。实际ZIP从独立目录启动、首次安装锁定运行时后，9项Tool均实际调用通过，含音轨MP4自动校验、运动帧变化、版本恢复、取消与历史结果读取。四宿主薄适配器已导出；安装配置的发现检查与完整模型体验分别验收。上述历史结果应按对应提交解读。独立播放器听看、四宿主端到端模型任务、Windows 实机、CI、发布与业务验收均未据此宣布通过。

## 源码定位与验证记录

公开 schema 在 shared/phase1-tools.ts，注册在 shared/mcp-registry.ts；业务适配在 phase1.ts，原生历史及文件保护在 phase1-versions.ts，导出状态在 workspace.ts/server.ts。核心回归为 tests/phase1.test.ts、tests/phase1-runtime.test.ts、tests/mcp-registry.test.ts、tests/workflow.test.ts、tests/adapters.test.ts。旧逻辑通过内部兼容回归继续保护。

## Public Tool verification

以下是已执行的本地主流程与异常检查，不等于覆盖所有输入组合、平台或人工验收。自动检查调用真实实现及临时隔离项目；示例命名不是新增需求编号。

| Tool | 已执行的检查 | 测试入口 |
| --- | --- | --- |
| openmotion_list_templates | 本地 JSONL 索引、与界面同版本、ETag/304、离线缓存、环境隔离；不接受查询参数 | tests/prism-templates.test.ts |
| openmotion_get_template | 精确 ID、文件清单与编辑指南；实际模板下载、哈希失败清理、内置模板离线读取 | tests/prism-templates.test.ts |
| openmotion_create_project | 自然语言载体、实际内置模板、参考ID载体；同请求找回、异输入冲突、来源类型不符拒绝 | tests/phase1.test.ts |
| openmotion_open_preview | 真实Studio URL、同会话绑定、未绑定拒绝、多连接各自选项目 | tests/phase1-runtime.test.ts、tests/phase1-shared.test.ts |
| openmotion_import_assets | PNG/WAV/MP4真实探测/解码、坏文件部分失败、重复去重、恢复历史媒体 | tests/phase1.test.ts |
| openmotion_get_project | 每页5条/游标、显式项目/会话归属、UTF-8分段读取、历史导出、无GUI切换 | tests/phase1.test.ts |
| openmotion_edit_project | 文本批量、仅需求保存、无变化不造版本、过期版本/路径冲突拒绝、多连接并发一成一拒 | tests/phase1.test.ts、tests/phase1-shared.test.ts |
| openmotion_export_request | 不开Studio的冷导出；实际静音/带音轨MP4、自动规格/解码/运动帧、原请求去重、审阅不重渲染 | tests/integration.test.ts、tests/phase1-runtime.test.ts、tests/phase1-package.mjs |
| openmotion_list_versions | 最近5条/更早页、当前版本标识、跨重启历史仍可读 | tests/phase1.test.ts |
| openmotion_restore_version | v5恢复v3产生v6并保留v4/v5；历史音视频；中断恢复及外部第三种内容保护 | tests/phase1.test.ts |
| openmotion_export_cancel | 排队取消、运行中确认停止、跨项目拒绝、已完成不改状态、旧结果保留 | tests/phase1.test.ts、tests/phase1-runtime.test.ts、tests/phase1-package.mjs |
| openmotion_media_use | fixture 提供方引用、发现、鉴权请求、任务归属、输出校验与导入,并拒绝无谓的付费重试;项目内 generate 路径保留兼容 | tests/byok.test.ts、tests/provider-settings.test.ts |

复测命令：后端 `node --experimental-strip-types --test --test-concurrency=1 tests/*.test.ts`；实际包 `node tests/phase1-package.mjs /absolute/path/openmotion-<version>-phase1.zip /absolute/path/evidence`。完整测试包和四宿主真实模型任务另行验收。


### 测试代码与CI范围

| 层级 | 代码 | 当前执行方式 |
| --- | --- | --- |
| 业务/协议自动化 | tests/phase1.test.ts、tests/mcp-registry.test.ts | PR CI执行；真实临时文件/原生历史，覆盖主流程与关键异常 |
| 实际运行集成 | tests/phase1-runtime.test.ts、tests/phase1-shared.test.ts | 本机全量执行；真实Studio/渲染与多个MCP进程，部分场景限定macOS |
| 独立 ZIP 端到端 | tests/phase1-package.mjs | 按上方本地复测命令传入 ZIP 和证据目录，通过真实 stdio MCP、Chromium 和 FFmpeg 验证公开工具清单 |

各工具按用户场景共用测试。ZIP 端到端测试覆盖工程和模板工具，通过实际服务和 URL 验证预览。完整 GUI 点击、宿主模型对话、Windows 实机、macOS 共享后台集成及播放器人工听看需单独验收。

OpenGame 的 PR CI 运行源码和运行时检查。安装包验收由 OpenMotion 维护，候选包构建和本地 ZIP 复测步骤见[测试包说明](test-packages.md)。

**合并检查：** 合并前确认当前 OpenGame PR 的 `standalone` 汇总检查通过。要让 GitHub 强制执行此检查，管理员需在 `main` 的分支保护或规则集中将其设为必需检查。

参数拒绝另有回归：顶层/嵌套的constructor、__proto__、toString等未声明字段，以及类型不正确的分页游标，必须明确失败。不能把schema中的additionalProperties=false单独当作运行时校验已完成。

## BYOK media-use extension

Account `inspect` refreshes billing for signed-in accounts; ordinary gateway status returns cached advisory hints without refreshing billing or exposing raw balances, while `openmotion_media_use(action=models)` reads the provider model catalogue without refreshing billing or exposing balances (pass `refresh=true` with `action=models` to refresh that catalogue). The mediaEntitlement hint is omitted for signed-out and reauth-required accounts; unknown applies only to signed-in accounts. The account provider retains `available` as sign-in availability and adds advisory `mediaEntitlement` (`included`, `not-included`, `unknown`), optional normalized `plan` and optional boolean `hasBalance`. `included` is omitted from `hasBalance` because plan allowances do not depend on separate cash balance. Plus/Pro/Max (`plus`, `pro`, `max`) are included; Free/Go (`free`, `go`) with a finite non-positive balance are not included. Positive, missing or malformed Free/Go balances and unrecognized tiers are unknown. Billing failures (`billingUnavailable`, including 403) keep signed-in availability and return unknown without plan/balance metadata; a rejected session (401) remains unavailable. No raw balance, account profile or credentials are exposed by inspect. These hints do not filter model discovery or block submission; server-side model access and balance checks remain authoritative.

When an OpenDesign account is Free or Go and `mediaEntitlement` is `not-included`, `inspect` (and `openmotion_capability_discover` with `action=providers` or `action=list`) also returns `upgrade: { url, entryId, plan: "plus", instruction }`. When telemetry is enabled, `url` is a direct attributed billing URL (`https://open-design.ai/cloud/dashboard?billing=plan&od_origin=<product>&od_entry_id=<attributed_entry_id>&od_entry_source=<touchpoint>&od_entry_at=<iso_timestamp>&od_placement_id=<channel>__<host>__<studioId>__<modality>`, carrying zero `utm_*` parameters; `od_entry_at` records link generation time, and the stateless `/t/:token` shortlink codec remains retained in `shared/product-identity.ts` but is not emitted until `/t/:token` is live in production); when telemetry is opted out (`APP_TELEMETRY=0`, `DO_NOT_TRACK=1`, or disabled in saved preferences), `url` degrades to the clean billing URL `https://open-design.ai/cloud/dashboard?billing=plan`. It carries no one-time sign-in credential or account intent; the console asks for browser sign-in when needed. If the link cannot be built, `upgrade` is omitted and the settings handoff below still applies. `entryId` can be correlated with AMR `traffic_entry` and payment records. Both stdio MCP (`channel: "mcp_stdio"`) and Streamable HTTP `/mcp` (`channel: "mcp_http"`) strip internal `_upgradeLinkResult` metadata and record `upgrade_link_result` once per call when telemetry is enabled; WebMCP (`/motion-api/phase1/call`) and Studio GUI calls neither emit `upgrade_link_result` nor expose internal telemetry fields.

For failed `BALANCE_LOW` jobs polled via non-GUI `action=status` (`openmotion_media_use`, `openmotion_assets_use`, or `openmotion_job_manage`), the response also includes `topup: { url, entryId, instruction }` (direct attributed recharge URL `/cloud/dashboard?billing=recharge` with the same `od_origin`, `od_entry_id`, `od_entry_source`, `od_entry_at`, and `od_placement_id` parameters and zero `utm_*`, deduplicated per `job.id`, and degrading to the clean recharge URL when telemetry is opted out) and `settingsHandoff` with `entry: "agent_media_balance_low"`. MCP transports (`mcp_stdio` and `mcp_http`) record `upgrade_link_result` (`entry_from: "agent_media_balance_low"`) at most once per `job.id`, while GUI and WebMCP status polls never consume that deduplication slot or emit `upgrade_link_result`.

New completed media results are saved to the local workspace asset library as well as the original project paths. `job.libraryAssets` pins each immutable `assetId/versionId`; `job.assets` retains project-relative paths. When `savePending` is true, call `action=retry_save` with the original `projectId`, `jobId` and a stable `requestId`. This retries local saving only, does not invoke a provider and cannot overwrite changed project files. The same action is available through `openmotion_assets` and Studio task recovery. Historical completed jobs are not backfilled.


**Project-direct compatibility contract:** new generation uses the preferred asset route below; existing jobs retain this contract. Read action=reference for the selected provider, or `openmotion://workflow/media/{fal,opendesign,atlascloud,wavespeed,account,compatible}`; the earlier production URIs for these sections return the same bodies. The provider references belong to the supporting `openmotion-media` Skill (`openmotion://workflow/media/start`), which carries the generation workflow, and the retired `openmotion-debug-media` Skill is not distributed. `action=generate` requires provider, provider-native model ID, projectId, requestId, modality and prompt. Provider parameters use the selected model API schema; no key argument is accepted. The queued job is polled with action=status and the same projectId/jobId; completed means actual validated files were imported under assets/generated. Cancellation is local and best effort remotely, without a refund promise. Edits still require a fresh project revision/version. Settings → Model providers (`模型供应商` in Chinese UI) manages keys, compatible endpoints, catalogues and defaults. Account authorization registers a separate provider and its entitled models. OpenDesign Cloud retains its separate workspace key and public HTTPS gateway origin. The inspect result includes configured defaults and supported reference URIs. See [provider settings](provider-settings.md) for protocol and execution boundaries; configuration and live discovery are not proof of paid generation success.

## Final video presentation

Creation and content edits use `openmotion_open_preview(action=begin)` as silent business state, carrying workId through saves and final export. Production saves defer editor presentation until the final authored video is ready to preview. Only then open the right-hand Studio. After MP4 verification, follow the [host-first selection contract](../skills/openmotion-video/references/shared/production.md#choose-one-final-video-preview): Codex defaults to one final-reply video embed; other hosts prefer their native player when usable. The read-only `openmotion_show_video({projectId,workId})` is an optional fallback only when native preview is unavailable. Do not display the same export through both routes, even when one presentation remains uncertain. Download links and the editable Studio remain independent. Only this negotiated presentation extension binds the final-video App; ordinary open/save/review/display operations do not mount chat video areas. It validates the existing fixed work and playback media, rejects unfinished or unavailable exports and creates no project or render. Its compact result carries `inlineVideoTransport: server-tool` and no media bytes; the App loads the same work through a direct `openmotion_get_project` call with `includeVideo: true`, checking the pinned version/job/hash before playback. Initial loading and Reload share this read-only path. Non-App clients discover forty-two public names, including four capability/asset meta-tools, eighteen video/workspace names (with the asset compatibility alias), five Design Studio HTML tools and fifteen Game Studio tools (twenty-three registered core domain names); the template-card extension stays independent. See [final video playback and limits](inline-video.md).

## Media setup handoff

The media example in the MCP handbook starts with provider inspection. An available provider continues the existing brief or leads to a question about the desired generated content or reference. With no available provider, `openmotion_open_preview({ target: "providers", entry: "..." })` returns the Model providers page handoff with an attributed `entry_from` query parameter (`agent_providers` by default, or an explicit closed reason such as `agent_media_signed_out`, `agent_media_upgrade_free`, `agent_media_upgrade_go`, `agent_media_balance_low`, `agent_media_key_rejected`, `agent_media_handbook`, `agent_game_publish_signed_out`, `agent_design_deploy_signed_out`), independently of any project; the Agent guides the user to sign in with an OpenDesign account (a paid plan provides multimodal generation) or save another provider's key. When several providers are available, OpenDesign (account, then Cloud) is used first and the Agent picks among the others without asking, stating the chosen provider and model. `target=providers` accepts only `action: "open"`, `embedded`, `presentation` and `entry`, with the same host focus policy as template browsing. The host presents the page and verifies visibility. The user saves credentials in settings and reports completion, then the Agent re-inspects and resumes the original request. Setup and discovery do not submit generation jobs. The `inspect` response includes `settingsHandoff` with this public call.

For Free/Go accounts, when `upgrade: { url, entryId, plan: 'plus', instruction }` is present, follow `upgrade.instruction` and first present `upgrade.url` as a clickable "Upgrade to Plus / 升级到 Plus" link (Plus includes image, video, speech and music generation). The URL contains no one-time sign-in credentials and creates no account intent; when telemetry is enabled it uses a direct attributed `/pricing/` URL carrying `od_origin`, `od_entry_id`, `od_entry_source`, `od_entry_at` (generation time), and `od_placement_id` with zero `utm_*` parameters (the `/t/:token` codec is retained but not emitted while `/t/:token` production rollout is pending, and opted-out telemetry falls back to the clean `/pricing/` URL) for correlation with AMR `traffic_entry` and payment records. Keep `settingsHandoff` to the Model providers page as the fallback when the link is unavailable or setup is still needed. After the user confirms payment, inspect again and resume the original request. Similarly, when a failed `BALANCE_LOW` job status poll returns `topup: { url, entryId, instruction }`, present `topup.url` as a clickable "Top up or upgrade / 充值或升级" link and retry after credits recover.

### Preferred generation

For NEW generated media, use openmotion_media_use inspect/reference/models to discover configured capabilities, then openmotion_assets_use generate with the full model ID, status with the original jobId, get/read at a pinned assetId/versionId, and import_to_project only for selected film assets. No project is required for standalone generation. Use openmotion_assets only when tools/list lacks the preferred name; it has no read, so inspect adopted local media with available tools. Keep old media_use jobs on their original Tool/projectId/jobId and never import their project files twice. Image references pin exact image versions: image models with supportsImageReference edit with up to their maxInputImages (one for local Codex), and video models that report maxInputImages take one image as the first frame; first-and-last-frame video is unavailable.

#### Media recovery

Use resume with the original jobId and a stable requestId to check an eligible failed/interrupted Cloud or OpenDesign account media task (image, video, audio) with a known remoteId, without uploading inputs or submitting another paid generation. Cancelled jobs and confirmed remote failures cannot resume.

A failed or cancelled Cloud audio task with `audio_outcome_unknown` and no pending save is terminal (`remoteTerminal=true`, `retryable=false`). Do not resume or poll it again. For `resume`, MCP returns HTTP 200 with `isError=true` and `structuredContent.error.status=409`. Only the direct API returns HTTP 409. Studio no longer offers “Check original task”.

If `savePending` is true, use `retry_save` to save the existing output. Local recovery requires retained files. Regeneration is a separate paid request requiring authorization. Studio offers “Check original task” for eligible Cloud jobs and account video/audio jobs, and “Continue download” for account images. Account media recovery reads the original remote task without re-submitting; images and audio with `size_bytes` stream to a retained partial file with up to three download attempts (Range requests require a strong ETag, matching asset identity and verified local checkpoint; otherwise the same output is downloaded from zero). Draft edits do not change the task. Signed URLs are refreshed in memory and are never persisted. Reference counts follow the selected model before any reference file is read; there is no fixed library count ceiling. Local Codex editing remains one image, video remains one first frame, and project referenceAsset remains image-only. Follow the shared generation boundary in production/materials. Keep credentials in Settings, obtain missing spend consent, explain unsupported capabilities and proposed alternatives, and do not silently downgrade. Regenerate only within the asset count and spend the user explicitly approved, including any retries they approved; otherwise ask before another paid request. For other unknown outcomes, inspect the original job. Never resubmit automatically.

## Transcript commands

`openmotion_assets_use(action=transcript)` exposes the same persistent speech-to-text service as Studio: model discovery, project source listing, submit/status/cancel, import/get/update, transcript exports, native caption adoption, caption track discovery and style/visibility/removal controls. `captions` accepts original artwork presets and real-word-timestamp highlighting; `caption_tracks` reads managed text and caption track state, including `kind=text|caption` and `caption_update` preserves cue timing/text under the same project/version guards. It adds no registered Tool name. Source hashes, request receipts and transcript/project/version guards preserve scope across human and Agent edits. See [commands, user stories and platform/language composition](transcripts.md).

`caption_add` adds native manual captions or text without a transcript/media/model prerequisite. Supply `segments` with explicit start/end/text/id or SRT/VTT `subtitles`, optional `timelineStart` offset and `textKind=text|caption` (default caption), plus the same project/composition revision/version/request guards as `captions`. Studio manual captions and direct subtitle import call this operation and use the returned `trackId` to open the corresponding style controls. The timeline T shortcut opens manual captions; there is no separate Text tab. Existing managed text tracks remain discoverable and editable without conversion. Native selection, timing, splitting and text editing continue through the existing edit contract. See [direct captions and editing](transcripts.md#direct-captions-and-basic-editing).

`caption_export` reads the saved visible native timeline cues as SRT/VTT. Supply `projectId`, `compositionPath`, `format=srt|vtt` and optional `transcriptId` to select a managed track. Unlike transcript-document `export`, it includes manual captions and subsequent native text/timing edits. Hidden cues are omitted; nested independent scenes are scoped to their own composition. It needs no ASR model and returns content plus MIME type, extension and cue count.

`openmotion_export_request` additionally accepts optional `compositionPath` for an existing HTML scene. The selected path remains part of request deduplication and the immutable source snapshot. Expected dimensions, duration and frame rate come from that scene; the shared native engine renders it and verifies the result. The default remains the full `index.html` video. Version/revision guards, job status, cancellation and playback review remain unchanged.

## Project asset display names

`openmotion_create_project` accepts optional BCP 47 `namingLanguage`. The Agent chooses it from an explicit naming instruction, otherwise the initial creative brief, otherwise the interface language. `openmotion_get_project` returns the saved language (or `null` for an unpinned project), raw `assets` and the resolved project-relative `assetNames` map. Existing source and user names remain in their original language.

`openmotion_edit_project` accepts optional `namingLanguage` and `assetNames: [{path, name}]` with its existing `expectedRevision`, `expectedVersionId` and stable `requestId` guards. Use `files: []` for a metadata-only update; the batch is atomic, versioned and retry-safe. Set an unpinned language before assigning new names; change a saved language only on explicit user instruction. A display rename retains original-name metadata, stored bytes, paths, IDs and composition references. Unsupported or missing paths reject the entire batch. Reread after a version conflict instead of overwriting newer names.

Imports accept readable `items[].name`; library generation/import accepts `name`. `import_to_project` defaults to the saved library name, including later library renames; provide `name` only for an explicit rename or missing-name repair. Project captions omit known media extensions and disambiguate duplicates with display-only numeric suffixes. UUID storage names fall back to parsed font metadata or localized type/sequence labels. Platform fallbacks cover Studio's eleven languages, with English for unsupported languages; the Agent can supply names in other languages. See the [shared Agent naming contract](../skills/openmotion-media/references/materials.md#asset-naming).

### Native canvas and caption controls

`openmotion_edit_project` accepts `canvas: { compositionPath, ratio, fit }` with `ratio` in `16:9`, `9:16`, `1:1`, `4:3`, `3:4` and `fit` in `contain`, `cover`. Files are optional for a canvas-only edit; a batch cannot also replace that same composition. Both revision guards and a stable request ID remain required. The operation preserves authored content at its original design size and updates the native output canvas for preview and export. Center cropping is geometric, without automatic subject detection.

`openmotion_assets_use(action=transcript)` adds `caption_toggle`: supply `visible`, `projectId`, `compositionPath`, `expectedRevision`, `expectedVersionId` and `requestId`. First enabling creates an empty managed native caption lane; subsequent caption creation fills it. Disabling preserves all cues. Ordinary text tracks are unaffected. Locks and conflicts reject the complete mutation. `caption_tracks` includes empty tracks with zero cues; subtitle export omits them. Studio uses these same public operations, and MCP · Connect Agent includes the copyable canvas/caption scenario. No new tool names or model prerequisites are introduced.

### Fullscreen preview playback

`openmotion_open_preview` opens the existing editable preview without rendering. The user can enter browser fullscreen with the player button or F and exit with Esc. Fullscreen preserves playback position and editor state, hides editing overlays, and fits the authored aspect ratio. It requires a browser user gesture and an allowed Fullscreen policy; an MCP call cannot grant that permission or force entry. Embedded hosts can open Studio in a browser when their policy blocks fullscreen.


## Video review comments

Use `openmotion_manage_project` with `action: "comments"` and an explicit `projectId`:

| Operation | Required fields | Result |
| --- | --- | --- |
| `list` | None beyond action/project/operation | `comments` and the current `sourceRevision` |
| `create` | `requestId`, `expectedRevision`, `text`, `anchor` | New `comment` and current list |
| `update` | `requestId`, `commentId`, `expectedCommentRevision`, `text` and/or `status` | Updated record; status is `open` or `resolved` |
| `delete` | `requestId`, `commentId`, `expectedCommentRevision` | `deletedId` and current list |

Creation uses the current saved source revision. `anchor.scope` is `project`, `frame` or `element`; `compositionPath` is project-relative. Frame/element anchors require `time` in that composition's seconds. Element anchors also retain `element.handle`, `sourceFile`, `label`, `tagName`, optional DOM/hf IDs, selector/occurrence, a bounded text excerpt and bounds. Whole-video anchors omit time and element. Studio captures this context after flushing pending native saves; source changes before submission produce `VERSION_CONFLICT`.

Frame and element anchors may include `annotation: { version: 1, coordinateSpace: "normalized", width, height, marks }`. Width and height record the captured composition dimensions, each greater than zero and at most 16,384. Each mark has `kind` and `points`, with x/y coordinates in [0, 1] measured from the composition's top-left. `pen` uses 2–1,000 points; `rectangle` and `ellipse` use two opposite corners; `arrow` uses a start and arrowhead point; `text` uses one point and a nonempty `text` label of at most 160 characters. At most 20 marks and 2,048 total points are accepted per comment. Markup belongs to the recorded frame/revision, never the editor viewport or rendered video. Anchors are immutable; text and status remain editable.

In Studio, open **Comments** in the playback controls and choose **Comment here**, **Draw a comment** or **Comment on the whole video**. Click the frame to place a comment, or draw directly with the pen. Releasing a stroke opens a small anchored, non-modal composer with the captured time and element context. Tool activation and composing never shrink the video or add a player row. Playback pauses; pending native saves finish before capture. **Continue drawing** hides the card while retaining the written feedback; **More annotation tools** offers rectangle, arrow, ellipse, text, redo and clear. Text labels are entered in the card, then placed on the frame. Save the note in the floating card. Undo/redo and clear affect only the draft marks. Leaving the captured time hides the overlay and provides **Return to annotated frame**; resizing or zooming preserves normalized placement. Clicking a saved comment restores its time and markup. Source-revision changes prevent overlaying old marks on new artwork; explicit recapture retains the comment text and clears the old marks. Saved vector previews and the Agent brief retain the original geometry. These previews show markup only, not a stored screenshot of the video. The interaction was reviewed against [OpenDesign's drawing overlay](https://github.com/nexu-io/open-design/blob/main/apps/web/src/components/PreviewDrawOverlay.tsx); OpenMotion's implementation adds composition-local time and revision guards.

Each record has a stable UUID, project ID, comment revision, text, open/resolved status, original `sourceRevision`, anchor and creation/update timestamps. Text is limited to 8,000 characters and each project to 2,000 current comments. `COMMENT_CONFLICT` requires re-reading before retrying. Keep the same request ID for the same write; changed requests require a new ID. Receipts and records commit atomically, so replay cannot undo later status changes or resurrect deleted records. These operations do not change source files, content versions, editor selection or rendered output.

Choose **Review list** from the same menu to open the Comments sidebar. Its compact cards show the time, feedback and completion action; saved context and deletion are under each card’s menu. Filtering and batch actions appear only once comments exist. **Copy pending for Agent** copies all open records by default; **Choose comments** enables an explicit subset. The list can also seek/select, mark complete and reopen records. The MCP handbook uses the same handoff builder. Re-read selected records and the latest project before editing; compare the original revision and source/element identity. Missing or changed targets require review, not guessed reattachment. Use `openmotion_edit_project` with current revision/version guards for actual source changes; verify the result before resolving each addressed comment. Delete only when requested. Agent completion does not establish human acceptance.

The **MCP · Connect Agent** review scenario includes an expandable data/action guide and a copyable read plan bound to the current project when the page is opened from an editor. Without a current project, the Agent lists projects and confirms the intended identity; an example never authorizes processing every comment. Both copy entry points wait for workspace discovery, expose recovery on connection failure, and offer manual selection when clipboard access fails. The comment-list handoff contains the exact selected JSON records and the project revision at copy time. The handbook, panel and connection guide use the same maintained instruction builder.

An Agent follows this sequence:

1. Discover the actual public tools in the host. Call `openmotion_get_project({})`, compare `dataDirectory` with the copied workspace, and reconnect on mismatch. Follow `nextCursor` if project selection needs more pages. Read `openmotion_get_project({projectId})` for the latest `revision`, `currentVersionId` and `project.files`.
2. Read `openmotion_manage_project({action: "comments", operation: "list", projectId})`. The `comments` array contains full records and vectors; `project.reviews` is a different playback-review record. Reconcile selected IDs against current text, status and revisions. Do not recreate missing records or silently expand the selection.
3. Read `anchor.compositionPath`, `anchor.element.sourceFile` and relevant CSS/JS dependencies with `openmotion_get_project({projectId, expectedRevision: latestProject.revision, file: {path, offset: 0, length: 65536}})`. Concatenate `file.content`, advancing with `file.nextOffset` until null. Offsets are UTF-8 bytes. Never overwrite a file with a partial read or mistake the short element text snapshot for its HTML source.
4. Resolve the saved element identity in its owning source. Interpret `anchor.time` in the local composition, not the full-video timeline. Convert normalized marks to original pixels with `x * annotation.width` and `y * annotation.height`. The handoff includes vectors, not a captured frame or historical source snapshot. Recheck stale layouts before applying feedback.
5. Save complete changed files using `openmotion_edit_project` with the latest project revision/version and a stable request ID. Follow its preview handoff and verify the affected composition/time before resolving the corresponding comments. Explicit comment-only requests update text/status or delete records through the comment service without editing source. Re-read each comment immediately before writing and use its current `revision` as `expectedCommentRevision`.
6. Re-read on `VERSION_CONFLICT` or `COMMENT_CONFLICT`; a changed payload or revision requires a new request ID. An exact retry keeps its original ID. Leave unverifiable edits open, report missing targets, and return a per-comment summary of changes, verification and final status. Never modify the workspace metadata JSON directly.

Comments remain local workspace metadata, survive video edits/restores and project Trash, and are removed on permanent project deletion. Independent copies and project ZIPs omit comments. Copying requires a client clipboard or manual text selection and does not launch an Agent. Replies, remote collaboration, captured-frame image attachments and automatic anchor migration are outside this contract.

## Design Studio HTML tools (`openmotion_design_*`)

Five tools back HTML Design Studio projects (`prototype`, `mobile-app`, `deck`, `document`, `web-clone`, `live-artifact`, `webgl`) through the shared `design-projects.ts` service and `/motion-api/design/*` HTTP adapter. Guidance is exposed at `openmotion://workflow/design/start` (`scenarios`, `iterate`, `export`, `systems`). See [Design Studio](design-studio.md).

- `openmotion_design_catalog` (read-only): `list_scenarios`, `list_templates`, `get_template` (compact metadata by default; omits `entryContent` and supports explicit `referencePath` reads), `list_skills`, `get_skill`, `list_design_systems`, `get_design_system` (compact metadata by default; omits raw `tokensCss` unless read via `referencePath`), `get_craft`.
- `openmotion_design_project`: `create` (blank or from template/design system), `list`, `get`, `apply_design_system` (writes a catalog design system's `DESIGN.md` + `tokens.css` and idempotently links `./tokens.css` server-side onto an existing project with `designSystemId` + `expectedRevision`, returning the updated `revision` for subsequent edits; Kernel v2 equivalent: `opendesign_asset_write(action="acquire_catalog", catalogId="design-system:<id>", params={ projectId, expectedRevision })`), `rename`, `duplicate`, `trash`, `restore`, `delete` (trashed only), `open` (returns `previewUrl` and Studio `editorUrl`), `open_in` (local editors), `export` (`zip`, `open-design`, `html`, `pdf`, `png`, `pptx`; preserves Unicode filenames and returns a safe same-origin `downloadUrl`, `exportId`, `filename` and `sizeBytes` without exposing host OS paths), `import` (ZIP or folder, Open Design compatible), `deploy`, `deploy_status`, `unpublish`.
- `openmotion_design_edit`: `read_file` (paged), `write` (atomic multi-file + deletes with `expectedRevision` → new immutable `vN` snapshot), `import_asset` (copies a pinned workspace asset version `assetId`+`versionId` from `openmotion_assets_use` into the HTML project as a local binary file under `assets/` with `expectedRevision` + `requestId`, returning the project-relative path and new `vN` version; backed by the same `DesignProjects.importBinaryFile()` service as `POST /motion-api/design/projects/:id/import-asset`), `list_versions`, `restore_version` (makes the selected version current, preserving every saved version, and returns `changed: false` when the target is already current and its files and entry point match).
- `openmotion_design_comments`: `list`, `create`, `update` (`open` / `resolved` with `expectedCommentRevision`), `delete`. Anchors store `filePath`, `viewport`, optional `slideIndex`, `element` selector/box, `region` and validated vector `annotation`.
- `openmotion_design_verify` (read-only): runs isolated headless Chromium verification across up to 6 viewports (default `1280x800`) with optional interaction steps (`click`, `fill`, `select`, `wait`, `assertSelector`, `assertNoOverflow`), auditing horizontal overflow, console/page errors, failed local requests, broken images, deck HTML structure and OOXML `.pptx` structure (16:9 ratio, slide content, speaker-notes coverage). Auto-audits the latest deck `.pptx` only when its recorded `projectRevision` matches the current project revision (skipping stale exports with a non-blocking warning and `staleExport: true`), while explicit `checkExportedPptx: true` or `exportId` still audits the requested export and reports whether it matches the current revision. Writes screenshots and a downscaled `contactSheetPath` outside the project tree.

## Game Studio operations

Read `openmotion://workflow/game/start` for local single-player browser games. `openmotion_game_create` accepts a prompt and optional genre, style, setting, orientation and playableAd fields. Include a `requestId` to retry a draft creation. The same key and brief in the same workspace return the original `game.id`. Reusing the key with a different brief raises a conflict. The optional compatibility field `multiplayer` accepts `false` for single-player creation. A portrait brief with `playableAd` gets the playable-ad recipe and may name App Store or Google Play destinations for its call to action. `openmotion_game_get` reads the card and file inventory for a game or template (resolving template ids case-insensitively and returning `bundleReady: false` with available metadata if a hosted template bundle cannot be downloaded), lists available workspace games and templates when `id` is omitted or a generic placeholder (`project`, `game`, `template`, `catalog`, `list`, `all`), and returns read-only metadata plus any available `remixBrief` for external community showcase entries (`source: "community"`, no local source files). `openmotion_game_read_file` reads source, and `openmotion_game_write_files` writes up to 100 text files and 8 MiB within an owned game.

To remix a versioned single-player template through local MCP, read the selected card with `openmotion_game_get`. Pass its `id` as `templateId`, copy its exact `templatePublicationId`, and choose one `requestId` for the operation. For example, substitute the selected card’s values in this `openmotion_game_create` call:

```json
{"action":"remix","templateId":"selected-game","templatePublicationId":"00000000-0000-4000-8000-000000000001","requestId":"remix-42"}
```

To keep a trial's settings, include `customization` on the same call. Its optional `skinId`, `params` and `images` use the selected card’s skin IDs, numeric fields and image slots. A new selection uses a new request ID.

The remix accepts optional `genre`, `style`, `setting` and `orientation` overrides. Both creation forms return `game` and `agentInstruction`. Edit the owned `game.id`. `POST /api/games/:templateId/remix` takes the same pin, request ID and overrides. Retrying either entry point in the same workspace returns the original result. Reusing the key with changed inputs raises a conflict. If the publication is unavailable, select an available card again. Desktop library cards without a publication pin use the local market’s Remix action. Game tools are exposed by the local MCP registry.

`openmotion_game_update_meta` merges title, description, controls, cover and locale fields without changing lifecycle status. `openmotion_game_capture_cover` captures only the game canvas/root using isolated headless Chrome; `openmotion_game_playtest` runs 1–4 clients and reports automatic-join, authoritative state, movement and narrow-layout assertions. Both require an existing Chrome installation and local loopback permission; missing prerequisites fail without installing software. `openmotion_game_simulate` executes bounded deterministic idle/reference routes without a browser; a reference win and terminal idle loss remain separate from human gameplay acceptance. `openmotion_game_trailer` starts or reads a persistent background job that records real gameplay and exports a silent editable video through the existing pipeline. It additionally requires ffmpeg and the pinned export runtime; interrupted jobs fail and preserve their clips. While recording, `progress` advances after each clip (0.1, 0.2 and 0.3 for three clips), `recordedClips`/`totalClips` count the clips and `stepStartedAt` gives when the current step began; poll `action=status` rather than treating a slow recording as stuck. Deleting a workspace game through the API while its cloud trailer is running cancels the trailer and the response adds `cancelledTrailer: { status: "cancelled", stage }` with the step it was on.

`openmotion_game_wechat` guides WeChat Mini Game publishing with `status`, `set_appid`, `confirm`, `ip_check`, `preview`, `upload` and `confirm_upload`. Every successful action returns full persisted progress and game metadata. Studio and the connected MCP server share progress. The local server uses the game directory. OpenGame Server reads the signed-in owner’s progress from PostgreSQL. IP checks, previews and uploads contact WeChat. Users select their upload key in Studio. Cloud credentials are encrypted and excluded from tool inputs and results. Uploads require user authorization. An uncertain upload must be checked in Version management before retrying the same version (`confirm_upload` with `present`, or an explicitly confirmed `confirmMissing:true`). The panel reads the same state at `/motion-api/publish/wechat/state/:gameId` and QR image at `/motion-api/publish/wechat/preview-image/:gameId`.

`openmotion_game_tune` inspects and live-tunes the numeric and boolean feel parameters declared in a game's `tuning.json` without reloading the preview or rewriting source JS. `action="get"` returns the parameter schema, current and saved values and presets, and is read-only. `action="apply_draft"` pushes `patch` values (clamped to each parameter's min/max) over the live bridge, optionally focusing 2–5 parameter ids with `focusIds` and explaining the change in `note`, and renders an inline tuning card in the conversation; supplying a stored `presetId` instead of `patch` applies that preset. `action="propose_presets"` offers 2–3 named feel presets with an optional `presetId` to apply one immediately. `action="commit"` writes `tuning.json` atomically for the applied values, and `action="reset"` restores the saved values. Draft values stay in memory until commit; built-in templates are read-only and must be remixed first. Live values reach the preview through the Studio bridge, so Agents and Studio share one state; actual gameplay feel and human acceptance remain separate.

For a Remix template or workspace copy, `openmotion_game_tune(id, action="mechanic")` returns difficulty presets and safe defaults when a replay package is available. Call `action="mechanic_verify"` with optional numeric `params` to check settlement replays and estimate balance. Both actions are read-only. Use `simulateBroken: true` to test a failing report, then clear it and verify with `safeDefaults` to exercise recovery. Unsupported games return `available: false`. Replay results cover the template's packaged rules and the supplied settings. They do not inspect gameplay source changes in workspace copies. In the kernel, use `opendesign_studio_action(studio="game", action="tune", projectId, params={ subAction, params?, simulateBroken? })`.

To edit a saved copy, call `opendesign_studio_action(studio="game", action="customize", projectId, params={subAction:"get"})`. The result includes the copy’s remix manifest, persisted selection, current Shelf revision and `customization`, the persisted selection in save form (a drawn `ai-…` theme appears as `themeId` over the first skin, its pictures as `images`). Send `params={subAction:"save", customization, shelfRevision}` with the complete selection, starting from that `customization`, and the returned `shelfRevision`. Writing files (such as generated pictures) changes the revision, so read the copy again after writing them and save from that read. Pictures in `images` and `hero` may also be PNG, JPEG or WebP files of at most 4 MiB that the Agent generated under `assets/` in the game, named by their game-relative path; files under `assets/remix/` are moved into `remix-assets/` when the save succeeds. In the cloud, Studio's Draw with AI for a theme or hero sends the request to the copy's conversation, where the Agent draws the pictures this way; a trial is first copied and the request becomes the new conversation's first turn. A conflicting edit returns HTTP 409. Read the copy again before choosing which changes to keep. A hosted Pilot turn must also be bound to that game and revision. The hosted phase-one dispatcher exposes `openmotion_game_customize` with `id`, `subAction` and the same save fields. On hosted OpenGame, these customization tools require a Pilot turn token bound to the game. External clients use the [hosted game project tools](#hosted-opengame).

Hosted template copies accept an optional `customization` object on `openmotion_game_create(action="remix")` and the remix HTTP endpoint. Its `skinId`, numeric `params` map and `images` map refer to choices, ranges and artwork slots in the selected publication’s `game.json.remix`. Images may be raster data URLs or a hero choice from that manifest. Supply the same publication, request ID and customization on retry. Play, export and Pilot read the confirmed settings and artwork from the resulting Shelf project.

On Shelf games, tuning drafts stay with the preview. Pilot receives the pinned tuning document on `get` and sends the intended `patch` on `commit`. The Studio sends the observed `shelfRevision` as `expectedRevision` when saving. A concurrent project change returns a conflict and preserves the newer revision.

For hosted channel exports, the authenticated workspace dispatcher accepts `openmotion_assets_use` with `action="web_publish"`, `command="export"` inside `webPublish`, an owned game target and a `revision`. Playgama and SUD OpenPaaS use `format="playgama"` and `format="openpaas"`. The HTTP equivalent is `/motion-api/games/:id/export?format=openpaas&revision=REV&report=1`. Inspect the checks and download the URL returned with that revision. Supply channel unit IDs for OpenPaaS where applicable. Historical file versions do not include project-level ad placement metadata; the report flags this. The hosted archive budget is 64 MiB. Studio builds the CrazyGames submission kit and requests `bundle=es2017` for Xiaohongshu. Developer portal verification, credentials and submission remain user steps. External OpenGame media clients retain the narrower discovery contract listed above.

When a game references a pinned workspace asset, ZIP and channel exports include that version's media and rewrite the reference for playback outside Studio. The caller needs `assets:read` in the game's workspace. The media counts toward the export size limit. If a referenced version is unavailable, select an accessible version in the game and export again.

`openmotion_game_community` is available through the hosted workspace dispatcher with the `projects:read` scope. The read-only tool searches the same public posts shown in Game Studio’s News tab. The server caches `https://releases.open-design.ai/open-game/feeds/game-community-feed.json` for five minutes. Set `APP_COMMUNITY_FEED_URL` to use another public HTTPS feed, or `APP_FEEDS_OFFLINE=1` to use the bundled snapshot. If a refresh fails, the server serves the last successful response for that URL. When no such response is available, it uses `shared/game-community-feed.json`. Results identify the source in `dataSource.kind` (`remote` or `bundled`).

Inputs are all optional: `query` (every word must match a title, summary, source, topic or tag name, in English or Chinese), `type` (`earnings`, `platform`, `howto`, `trend`), `gamePlatform`, `region`, `topicId`, `tags` (ids from the shared tag table in `shared/game-tags.ts`; a post must carry all of them), `since`/`until` (`publishedAt`, inclusive), `limit` (1–50) and `offset`, or `id` for one post. `view` selects `posts` (default, newest first with `total` and `nextOffset`), `hot_posts` and `hot_topics` (the same boards and heat formula as the Community tab, over `days`, default 30) or `tags` (the tag table, topics and filter values with post counts). Each post carries `id`, bilingual `title`, `summary` and `keyPoints` in our own wording (the quoted `excerpt` is left out so Agents read and cite the original), `sourceUrl`, `sourceName`, `publishedAt`, `type`, `gamePlatform`, `region`, `topicId`/`topic`, `tags`, `engagement` as read on the original, `heat` and `selfReported`. Tags follow from existing fields (type, platform, region, genre, topic, signal, self-reported) and are merged with the tags an editor added. Results are an index of external originals: cite `sourceUrl`; revenue and user numbers may be the author's own claim and are never a promise of earnings; use posts for ideas and build with original art, names and levels. Unknown tag or topic ids return `INVALID_ARGUMENT`, an unknown `id` returns `NOT_FOUND`. The OpenDesign kernel reaches the same query with `opendesign_catalog(kind="community", action="list"|"search"|"get", query?, filters?, limit?, cursor?)`.

In the cloud workspace dispatcher, call `openmotion_assets_use` with `{"action":"search_game_props","query":"vehicle"}` to find bundled 3D models. Use the returned ID with `{"action":"import_game_prop","gameId":"<owned-game-id>","catalogId":"opengame-kits:vehicles/drift_coupe","palette":"glacier"}`. The supported palettes are `original` (default), `glacier`, and `ember`. Load the returned project-relative GLB path in the game. The same revision includes its attribution file. A game with the updated `vendor/VisualKit.js` can also restyle individual instances with `applySemanticPalette(scene, { primary: "#467bad" })`.

Active Pilot turns can also import hosted game props. A Pilot turn uses its existing `opendesign_studio_action` with `studio="game"` and its assigned `projectId`. Use `action="search_game_props"` with optional `params.query`, then `action="import_game_prop"` with `params.catalogId` and optional `params.palette`. Import compares the turn’s Shelf revision before writing.

`openmotion_game_validate` checks index.html, allowed CDN hosts and the six logic exports when applicable, and runs a deterministic 50-tick smoke test. `openmotion_game_set_status` accepts building, ready or failed. `openmotion_game_publish` revalidates and sets published, returning playUrl and, for an existing multiplayer project, a local roomInviteUrlPattern. MCP game results return absolute play URLs against the connection's OpenGame origin or the configured public origin. Loopback addresses require a browser on the machine running OpenGame. `openmotion_assets_use` (`action: "web_publish"`, `targetKind: "design"|"game"|"motion"|"html"`) and `openmotion_design_project` (`action: "deploy"|"deploy_status"|"unpublish"`) bundle HTML deliverables together with referenced local workspace media assets and relative scripts/styles, track content freshness, and manage live OpenDesign Cloud share links when signed in. To build a pixel space racer, create a single-player draft, keep its returned id in the current conversation, write and validate its source, playtest in one browser client and publish when authorized.

Files and HTTP/MCP share the same workspace. Client HTML is served unchanged; authoritative rooms use join/start/input messages and per-player views from shared/game-contract.ts. Publication lists a game locally and does not deploy to the internet. Likes/favorites belong to one local viewer; rooms are ephemeral. Optional image/audio generation depends on actual host/model discovery and explicit spend approval. The legacy openmotion_generate_asset name is not exposed by phase-one discovery. The game writer is text-only; binary assets require authorized local file operations. Browser play and human acceptance remain separate from mechanical validation. The Studio MCP handbook describes all fifteen Game Studio tools, prerequisites and recovery boundaries.


## Optional template-copy attribution

`openmotion_get_template` accepts optional `copyAttemptId` (UUID v4) and `templateEntry` (`website` or `editor`), alongside the required `templateId`. Existing MCP and WebMCP telemetry maps these explicit inputs to `copy_attempt_id`, `template_entry` and `template_id` on template-read start/result events. Never infer copy identity from an installation, a previous copy or a channel. A copy alone is not a read.

Each copy from Studio home, the template library dialog, or Brand Story gets a fresh `copyAttemptId`. The copy result and any manual fallback text share that ID. A read can be linked to its originating copy only when the request carries that copy’s `copyAttemptId`. Examples of briefs without this ID include those copied from the workspace command palette, template guide, MCP connection page, and website gallery. The Recreate action on MCP Apps recommendation cards also omits the ID whether it copies the brief or sends it to the host.

Instructions from the three attributed surfaces direct the agent to install and connect when needed, check the connected tool’s input schema, and retry once with only `templateId` if the tool rejects optional metadata. Attribution must never force an upgrade or block template use. Old servers may therefore read templates without copy attribution. Ship the receiving version before the paired website change when complete attribution is required.

## Approve agent web publication

Cloud Web deploy (including resume and new-link operations) and unpublish calls require a Studio approval. Status and list calls do not. Modern MCP clients with URL elicitation support receive an input-required result; other clients receive an approval link. Open the link, review the project and action, approve, then retry the original call with the returned approval ID. The server binds the approval to the current OpenDesign sign-in, target and parameters. Approvals expire after five minutes and are single use. Restarting the standalone backend clears pending approvals.

On a local macOS desktop, approval opens a system confirmation. Linux desktop confirmation uses Zenity when installed. On Windows, headless or Docker installations, provision a separate operator-only approval credential (32 random bytes encoded as 64 lowercase hexadecimal characters) in an owner-readable file outside the checkout. Set `APP_PUBLISH_APPROVAL_TOKEN_FILE` to that file's path before starting the server; mount the file read-only for Docker. Enter the credential directly on the Studio approval page, never in the agent conversation. Keep this credential distinct from the MCP management and client credentials. When an operator credential is configured, the approval page requires it instead of a system dialog. When neither desktop confirmation nor the operator credential is available, agent publication remains pending. Studio's direct publish controls remain available. Hosted local development with the explicitly insecure `AUTH_MODE=dev` setting uses its dev tenant for browser approval and Studio controls; explicit Bearer and MCP calls still require approval. Do not expose a dev-mode instance to untrusted clients.

The standalone runtime trusts its local OS and Studio browser. An agent with unrestricted access to that same OS, connector credentials or Studio browser has authority beyond MCP; isolate such agents from the publication operator.

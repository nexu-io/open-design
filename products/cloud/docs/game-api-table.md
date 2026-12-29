# Mounted Game HTTP contract

## Gateway coverage

The OIDC matcher at od-platform `e930e8e` accepts 37 of the 128 gateway rows below. Only three allow anonymous requests today. Eight other matches need anonymous access for public content. The separate anonymous mount accepts three general reads and two pinned template requests.

The remaining 91 rows comprise 61 missing rules, 20 signed resource reads, six local operations, three legacy paths and one proposed preview ticket. Each row represents a method, path and response variant. The table includes conditional actions and historical artifact readers.

## Direct requests

Use the returned URL without the `/api/game` prefix. Never forward session cookies or shell headers to object storage.

| Target | Method | Request and headers | Response | Requirements and gaps |
| --- | --- | --- | --- | --- |
| `uploadUrl` from the chat ticket | PUT | File bytes, `Content-Type: application/octet-stream`, browser-generated `Content-Length` equal to `sizeBytes` | Empty 2xx | Cross-origin HTTPS, 600 seconds, 50 MiB maximum. Allow PUT in CORS and the storage origin in `connect-src`. Omit credentials and referrer. Reject redirects. |
| `downloadUrl` from the export report | GET | No body. Set `X-Game-Export-Proof` to the report's `downloadProof` | BIN package, `application/octet-stream` | One private object per authorized request, valid for 60 seconds. Allow cross-origin HTTPS GET and the proof header in storage CORS and the storage origin in `connect-src`. Omit credentials and referrer. Reject redirects. |
| `downloadUrl` from the model preview ticket | GET | No body or shell headers | Model bytes | Game must authorize each file and issue a short-lived cross-origin HTTPS URL with CORS. Reject redirects. |
| `frameUrl` from the model preview ticket | GET | No body | HTML preview page | Allow the fixed isolated HTTPS origin in `frame-src`. Require `/model-preview/v1/index.html`. |
| `url` from `/games/:id/preview-url` | GET | Preserve revision and template query parameters | Game HTML and related resources | Enforce the trusted preview origin, path and template pin. |

## Gateway requests

- Add **/api/game** to each path. Each parameter occupies one encoded segment except `*file`. Preserve queries, including revision, template pins and repeated community item IDs (up to 30). C means forward to **/cloud-api**, M means the Game backend registers **/motion-api** instead (see src/entrypoints/api.ts). Do not route M to the Motion service.
- OIDC **public** allows anonymous GET without either session. **owner** matches the route but requires matching Game and Motion account and workspace. **owner+** matches an authenticated route that also needs anonymous access to public content. **missing** needs a method/path rule for the feature. **signed** identifies a current binary or raw reader requiring Game-issued, short-lived, single-resource HTTPS URLs. Never enable a general binary proxy. **local** is unreachable in diskless mode or depends on a local capability. **legacy** is only an adapter or historical path. **new** marks a requested contract outside the baseline.
- The separate anonymous game-mount reader accepts only GET. Its **yes** rows retain only limit, offset, cursor, locale, category, sort. **pin** covers one registered template, card without query or preview with kind=template, the registered templatePublicationId and optional warm=1. All other rows are **no**. Health and OIDC session routes are shell operations.
- Default request has no body (–). A query lists keys, some optional. All other named payloads and all unmarked responses are JSON. Header **J** means Content-Type application/json, **A** means Accept application/json, **E** means browser EventSource Accept text/event-stream and Last-Event-ID on native resume, **R** means optional Range for direct media playback. **G** requires trusted edge cf-ipcountry or x-vercel-ip-country (in that order), strip caller values. **–** needs no extra header. Browser same-origin cookies, Origin on writes and Sec-Fetch-Site apply to product calls. SDK fetch can add X-OD-Release for shell version checks. Do not forward shell credentials to storage.
- SSE appears only on events. **UP** identifies upload steps and **BIN** raw reads. Keep JSON error status and bodies, including 401/403, stale revisions (409), size limits (413) and throttling (429). Keep SSE incremental, preserve named chat and chat-patch events and disconnect on cancellation. No required WebSocket.

| Method | Relative path | Request | Response | Headers | Upstream | OIDC | Anonymous mount |
| --- | --- | --- | --- | --- | --- | --- | --- |
| GET | /games/locales/:sha256.json | – | Locale dictionary (anonymous JSON) | – | C | missing | no |
| GET | /games/runtime-config | – | {publishMarket:cn/global,previewOrigin:string/null} (anonymous) | G | C | owner+ | no |
| GET | /games | ?locale | GameCatalog | – | C | public | yes |
| GET | /games/external-feed | – | External playable feed | A | C | public | yes |
| GET | /games/external-cover/:id | – | BIN image | – | C | signed | no |
| GET | /games/market-trends | – | Market trends or 204 | A | C | owner+ | no |
| GET | /games/trend-board | – | Trend board | A | C | owner+ | no |
| GET | /games/community-feed | ?limit,offset,locale,id,id | CommunityFeedResponse + CommunityPage | A | C | owner+ | no |
| PUT | /games/community-feed/:id/like | {liked} | Like totals | JA | C | missing | no |
| PUT | /games/community-feed/:id/reactions | {reaction,on} | Reaction totals | JA | C | missing | no |
| PUT | /games/community-follows | {communities,topics} | Follows | JA | C | missing | no |
| GET | /games/search | ?q,scope,limit | GameSearchResponse | – | C | owner+ | no |
| GET | /games/interactions | ?ids | {items:Record<id,GameInteractionSummary>} | – | C | owner+ | no |
| POST | /games/random-trial | GameTrialRequest | SelectRandomGameFeedResult | J | C | missing | no |
| GET | /games/:id | – | Game metadata | – | C | owner | no |
| POST | /games | GameBrief + referral | GameCreated | J | C | owner | no |
| DELETE | /games/:id | – | {deleted,id} | – | C | owner | no |
| GET | /games/:id/catalog-cover/:pin | – | BIN WebP (when no public CDN URL) | – | C | signed | no |
| GET | /games/:id/card | ?templatePublicationId,details | GameCard | – | C | owner+ | pin |
| GET | /games/:id/preview-url | ?kind,rev,revision,templatePublicationId,warm | {url,expiresAt?,revision?} | – | C | owner+ | pin |
| GET | /games/:id/load-status | – | GameLoadStatus | – | C | owner | no |
| POST | /games/:id/load-reset | – | Status only | – | C | owner | no |
| POST | /games/:id/remix | GameRemixOptions + referral | GameCreated | J | C | owner | no |
| GET | /games/:id/remix-state | – | GameCard | – | C | owner | no |
| POST | /games/:id/remix-state | {customization,expectedRevision?} | GameCard | J | C | owner | no |
| POST | /games/:id/play | {source?} | GameCard or GameInteractionSummary | J | C | owner | no |
| POST | /games/:id/reaction | {value,source?} | GameCard or GameInteractionSummary | J | C | owner | no |
| POST | /games/:id/favorite | {favorite,source?} | GameCard or GameInteractionSummary | J | C | owner | no |
| GET | /games/:id/tuning | – | GameTuningState | – | C | owner | no |
| PUT | /games/:id/tuning/draft | {patch,activePreset?,source?} | GameTuningState | J | C | owner | no |
| POST | /games/:id/tuning/commit | {patch?,expectedRevision?} | GameTuningState | J | C | owner | no |
| POST | /games/:id/tuning/reset | – | GameTuningState | – | C | owner | no |
| GET | /games/:id/mechanic | – | MechanicAvailability<MechanicMetadata> | – | C | owner | no |
| POST | /games/:id/mechanic-verify | {params,simulateBroken} | MechanicAvailability<MechanicReport> | J | C | missing | no |
| GET | /games/:id/handoff | – | GameHandoff | – | C | owner | no |
| GET | /games/:id/trailer | – | GameTrailer | – | C | owner | no |
| POST | /games/:id/trailer | {} | GameTrailer | J | C | missing | no |
| GET | /games/:id/trailer/video | – | BIN video | R | C | signed | no |
| GET | /games/:id/trailer/clips/:clip | – | BIN clip | R | C | signed | no |
| GET | /games/:id/files | ?revision | {files:[{path,bytes}],revision?} | – | C | owner | no |
| GET | /games/:id/playtests/:file | – | BIN playtest screenshot | – | C | signed | no |
| GET | /games/:id/play/*file | ?r,rev,revision,templatePublicationId | BIN source, HTML or media | R | C | signed | no |
| GET | /games/:id/compliance-audit | ?revision,chinaStore,refresh | GameComplianceAuditSummary | – | C | missing | no |
| GET | /games/:id/export | ?report=1,revision,target,bundle,format,orientation,network,ios,android,ctaText,startLevel,mode,difficulty,lang,rewardedUnitId,interstitialUnitId,bannerUnitId | {revision,fileName,mimeType,bytes,limitBytes?,passed,checks,downloadUrl,downloadProof} | – | C | missing | no |
| POST | /games/model-preview-ticket | {path} | {frameUrl,downloadUrl} or 204/404 | J | C | new | no |
| GET | /agent-runtimes | – | AgentRuntimeDirectory | – | C | public | yes |
| GET | /settings/agents | – | AgentDirectory | – | C | owner | no |
| POST | /settings/agents/check | {} | Agent check result | J | C | local | no |
| POST | /settings/agents/:id/inspect | {} | LocalAgent | J | C | local | no |
| POST | /agent-runtimes/bridge/:bridge/inspect/:id | {} | LocalAgent | J | C | missing | no |
| GET | /launch-host | ?context | {hostAgent?} | – | M | local | no |
| GET | /super-agent/resources | ?kind,query,limit,locale,modality,offset | SuperAgentResourceCatalog | – | C | missing | no |
| GET | /super-agent/preferences | – | {preferences:SuperAgentPreferences} | – | C | missing | no |
| PATCH | /super-agent/preferences | Partial<SuperAgentPreferences> | {preferences} | J | C | missing | no |
| GET | /super-agent/chats | ?gameId | {conversations:SuperAgentChatSummary[],externalTasks?} | – | C | owner | no |
| POST | /super-agent/chats | createSuperAgentChat input incl. requestId?,turn? | {conversation:SuperAgentChat,turnStarted?} | J | C | owner | no |
| GET | /super-agent/chats/:id | – | {conversation:SuperAgentChat} | – | C | owner | no |
| PATCH | /super-agent/chats/:id | {title?,pinned?,activeArtifactId?,permissionMode?,addArtifact?,removeArtifactId?} | {conversation} | J | C | missing | no |
| DELETE | /super-agent/chats/:id | – | {deleted} | – | C | missing | no |
| GET | /super-agent/chats/:id/events | – | SSE text/event-stream | E | C | owner | no |
| POST | /super-agent/chats/:id/turn | SuperAgentTurnInput | {conversation} | J | C | owner | no |
| POST | /super-agent/chats/:id/stop | {} | {conversation} | J | C | owner | no |
| POST | /super-agent/chats/:id/approve | {approvalId,accepted,alwaysAllow?} | {conversation} | J | C | missing | no |
| POST | /super-agent/chats/:id/compact | {} | {conversation,compactedCount,summary} | J | C | missing | no |
| POST | /super-agent/chats/:id/model | {model,requestId?} | {conversation} | J | C | missing | no |
| POST | /super-agent/chats/:id/queue | SuperAgentTurnInput | {conversation} | J | C | missing | no |
| PATCH | /super-agent/chats/:id/queue/:item | Partial<SuperAgentTurnInput> | {conversation} | J | C | missing | no |
| DELETE | /super-agent/chats/:id/queue/:item | – | {conversation} | – | C | missing | no |
| POST | /super-agent/chats/:id/queue/:item/send | {} | {conversation} | J | C | missing | no |
| GET | /super-agent/chats/:id/export | – | BIN ZIP | – | C | signed | no |
| POST | /super-agent/chats/:id/annotations | UP {dataUrl} | {id,screenshotUrl,screenshotPath} | J | C | missing | no |
| GET | /super-agent/chats/:id/annotations/:png | – | BIN PNG | – | C | signed | no |
| POST | /super-agent/preview-annotations/:session | UP {dataUrl} | {id,screenshotUrl,screenshotPath} | J | C | missing | no |
| GET | /super-agent/preview-annotations/:session/:png | – | BIN PNG | – | C | signed | no |
| POST | /super-agent/chats/:id/preview-snapshot | {path,width?,height?} | BrowserScreenshotResult | J | C | missing | no |
| DELETE | /super-agent/chats/:id/browser/:tab | – | Status only | – | C | local | no |
| DELETE | /super-agent/browser/:session/:tab | – | Status only | – | C | local | no |
| POST | /super-agent/external-tasks/:studio/:project/dismiss | – | {dismissed} | – | C | missing | no |
| POST | /super-agent/feedback | submitSuperAgentFeedback input | {id,createdAt,filePath,turnFeedback?} | J | C | missing | no |
| POST | /super-agent/uploads/tickets | UP {name,relativePath,chatId?,mimeType,sizeBytes} | 201 {uploadId,uploadUrl} | J | C | missing | no |
| POST | /super-agent/uploads/:id/confirm | – | {attachment:SuperAgentResourceAttachment} | – | C | missing | no |
| GET | /super-agent/uploads/:id | ?format=json | FileContentResponse | – | C | missing | no |
| GET | /super-agent/uploads/:id | ?download | BIN attachment | – | C | signed | no |
| HEAD | /super-agent/uploads/:id | – | File metadata | – | C | signed | no |
| GET | /super-agent/files | ?chatId,workingDir,query,limit | {items:SuperAgentResourceAttachment[]} | – | C | missing | no |
| GET | /super-agent/file-content | ?chatId,rootId,rootKey,path | FileContentResponse | – | C | missing | no |
| GET | /super-agent/file-content | ?raw=1,chatId,rootKey,path | BIN file | – | C | signed | no |
| POST | /super-agent/file-roots | {workingDir} | RegisteredFileRootEntry | J | C | local | no |
| GET | /models/status | ?refresh | GatewayStatus | – | M | missing | no |
| GET | /models/catalog | ?refresh | {models?:Model[],mode?} | – | M | missing | no |
| GET | /models | ?offset,limit,refresh | {models:Model[],nextOffset?} | – | M | missing | no |
| GET | /model-catalog/search | ?q,dimension,cursor,locale | {models:CatalogModel[],nextCursor?} | – | C | missing | no |
| GET | /model-catalog/kit-preview/:category/:name | – | BIN PNG | – | C | signed | no |
| POST | /model-catalog/open | {conversationId,query?} | {artifact} | J | C | missing | no |
| POST | /model-catalog/acquire | {conversationId,id} | {artifact} | J | C | missing | no |
| POST | /model-catalog/import | {gameId,catalogId,palette} | Import result | J | C | missing | no |
| GET | /template-catalog | ?category,covered,limit,offset,locale,query | TemplatePage | – | M | missing | no |
| POST | /phase1/call | {name:openmotion_assets_use,arguments,channel:gui} | AssetListResult or {asset} or {job} | J | M | missing | no |
| GET | /assets/:id/versions/:version/file | ?download,title | BIN asset | R | M | signed | no |
| HEAD | /assets/:id/versions/:version/file | – | File metadata | – | M | signed | no |
| GET | /assets/:id/versions/:version/media | – | BIN historical asset reference | R | M | legacy | no |
| GET | /assets/:id/versions/:version/thumbnail | ?spec | BIN thumbnail | – | M | signed | no |
| GET | /brand-kits/catalog | – | Brand kit catalog | – | M | missing | no |
| GET | /brand-kits/catalog/:id/:asset | – | BIN catalog artwork | – | M | signed | no |
| GET | /brand-kits/:id | – | Saved kit or 501 | – | M | missing | no |
| GET | /brand-kits/:id/files/:name | – | BIN package.zip, poster.png or preview.mp4 (deferred) | R | M | signed | no |
| GET | /exports/:job/view | – | BIN media stream | R | M | signed | no |
| GET | /exports/:job/download | – | BIN attachment | – | M | signed | no |
| GET | /exports/:job/file | – | BIN historical export | – | M | legacy | no |
| GET | /web-publish | – | WebPublishListResponse | – | M | legacy | no |
| GET | /web-publish/game/:id | ?filePath,refresh,sourcePath,embedUrl,title,revision | WebPublishStatusResponse | – | M | missing | no |
| POST | /web-publish/game/:id | {filePath?,workspaceId?,deployMode?,revision?,pinRevision?,name?,sourcePath?,embedUrl?} | {publication,deployment,url,updated} | J | M | missing | no |
| DELETE | /web-publish/game/:id | {filePath?,sourcePath?,embedUrl?} | {publication,deployment} | J | M | missing | no |
| GET | /web-publish/motion/:id | ?filePath,refresh,sourcePath,embedUrl,title,revision | WebPublishStatusResponse | – | C | missing | no |
| POST | /web-publish/motion/:id | {filePath?,workspaceId?,deployMode?,revision?,pinRevision?,name?,sourcePath?,embedUrl?} | {publication,deployment,url,updated} | J | C | missing | no |
| DELETE | /web-publish/motion/:id | {filePath?,sourcePath?,embedUrl?} | {publication,deployment} | J | C | missing | no |
| GET | /web-publish/design/:id | ?filePath,refresh,sourcePath,embedUrl,title,revision | WebPublishStatusResponse | – | C | missing | no |
| POST | /web-publish/design/:id | {filePath?,workspaceId?,deployMode?,revision?,pinRevision?,name?,sourcePath?,embedUrl?} | {publication,deployment,url,updated} | J | C | missing | no |
| DELETE | /web-publish/design/:id | {filePath?,sourcePath?,embedUrl?} | {publication,deployment} | J | C | missing | no |
| GET | /publish/wechat/state/:id | – | WechatPublishStatus | – | C | missing | no |
| POST | /publish/wechat/state/:id/appid | {appid} | WechatPublishStatus | J | C | missing | no |
| POST | /publish/wechat/state/:id/confirm | {step} | WechatPublishStatus | J | C | missing | no |
| POST | /publish/wechat/state/:id/confirm-upload | {present} | WechatPublishStatus | J | C | missing | no |
| POST | /publish/wechat/state/:id/ip-check | {} | WechatPublishStatus | J | C | missing | no |
| POST | /publish/wechat/state/:id/preview | WechatAdUnitsInput | WechatPublishStatus | J | C | missing | no |
| POST | /publish/wechat/state/:id/upload | {version,desc,confirmMissing?,...adUnits} | WechatPublishStatus | J | C | missing | no |
| GET | /publish/wechat/credentials | – | {saved:[{appid,savedAt}]} | – | C | missing | no |
| PUT | /publish/wechat/credentials | {appid,privateKey} | {appid,hasKey,savedAt} | J | C | missing | no |

## Gateway gaps

- **Unused POST rules.** Mounted Game does not use `POST /games/:id/update-meta`, `POST /games/:id/tuning/draft` or `POST /games/:id/tuning/presets`. Remove all three from the mounted gateway allowlist. Keep the backend handlers for other clients.
  - At integration commit `815aea0e3`, searching non-test sources in `packages/game/src`, `studio/src` and `shared` for `update-meta`, `tuning/draft` and `tuning/presets` found no metadata or presets HTTP calls. The metadata matches are unrelated timeline events and desktop styles. All three draft calls use PUT with JSON, including preset application (`studio/src/super-agent/gameTuningStore.ts` lines 298, 386 and 478). The built Game JavaScript likewise contains three draft paths and no metadata or presets paths.
  - The backend accepts both PUT and POST for draft updates, POST for proposing presets (`game-projects.ts` lines 8040–8052) and POST for metadata updates (lines 8249–8260). Only the PUT draft rule is needed here.
- **Export reports.** Allow only authenticated owner GET requests with `report=1` on `/games/:id/export`. Preserve the requested revision and format options. Game checks the user, workspace and project before packaging. Both ZIP and channel exports return JSON with `Cache-Control: private, no-store`. The separate proof is bound to the requesting user, workspace, game, revision and staged object. The signed URL alone cannot download the file. Treat the pair as a short-lived credential and omit both values from logs. Never proxy the binary response. Missing signing storage returns 503.
- **Locales.** Allow anonymous `GET /api/game/games/locales/:sha256.json` without a session or assertion. Forward to `/cloud-api/games/locales/:sha256.json`, which the standalone client reads directly. The filename contains 64 lowercase hexadecimal characters followed by `.json`. Preserve `Cache-Control: public, max-age=31536000, immutable` on success and `no-store` on 404.
- **Public reads.** The generic game ID rule matches `GET /games/runtime-config` but still requires an owner. Add an anonymous read and supply only trusted region headers. The default market is `global`. Return `Cache-Control: private, no-store`. Limit anonymous card and preview access to public templates. Game also accepts guest POST requests for random trials and play counts.
- **Uploads.** Forward the two JSON operations for tickets and confirmation through the OIDC Game session. Preserve the Game cookie, Origin and Sec-Fetch-Site. The fixed Test assertion bridge does not handle these routes. Limit ticket metadata to 32 KiB and normalized paths to 260 characters. Confirmation consumes the ticket once for the issuing user and workspace. Keep PNG annotation JSON separate. The legacy file POST relies on `X-File-Name`, `X-File-Path` and optional `X-Super-Agent-Chat-Id`, which the gateway drops. Mounted uploads use the signed PUT above.
- **Downloads.** The response filter accepts chat SSE but returns 502 for raw attachments and ZIP files. Game must issue signed URLs for binary readers. Keep JSON variants such as `format=json` and `report=1` separate from raw reads such as `raw=1`. A 204 or 404 on the model preview ticket disables that preview.
- **Conditional operations.** Restrict `/phase1/call` to the Game asset actions list, get, generate, status, retry_save and cancel. Confirm anonymous model and catalog reads separately. Review cross-product sharing in historical chats and sensitive WeChat operations before enabling them. Omit credential bodies from logs. Saved brand kits remain deferred.

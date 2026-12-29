import { destructiveActionAnnotations, externalDestructiveActionAnnotations } from './mcp-tool-annotations.ts';
import { gameGenres, gameStyles, gameSettings } from './game-contract.ts';
import { GAME_RUNTIME_KIT_IDS } from './game-runtime-kit.ts';
import { COMMUNITY_FEED_TYPES, COMMUNITY_FEED_VIEWS, communityGamePlatformLabels } from './game-community-feed.ts';
const reads = { readOnlyHint: true, openWorldHint: false };
const writes = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const object = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object', properties, required, additionalProperties: false });
const id = { type: 'string', pattern: '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$' };
const requestId = { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$', description: 'Choose once per game. Reuse with the same arguments in the same workspace to retry.' };
const gameOptions = {
  genre: { type: 'string', enum: [...gameGenres], description: 'Optional game genre; omit when unspecified.' },
  style: { type: 'string', enum: [...gameStyles], description: 'Optional visual style; omit when unspecified.' },
  setting: { type: 'string', enum: [...gameSettings], description: 'Optional game setting; omit when unspecified.' },
  orientation: { type: 'string', enum: ['landscape', 'portrait'] },
};
const runtimeKitsField = {
  type: 'array',
  maxItems: 10,
  items: { type: 'string', enum: [...GAME_RUNTIME_KIT_IDS] },
  description: 'Optional built-in runtime kits copied server-side into the new project (e.g. ["three-3d"], ["one-hand-input", "safe-audio"]). Solo games start with only a blank index.html unless requested.',
};
const brief = object({ ...gameOptions, runtimeKits: runtimeKitsField, prompt: { type:'string',minLength:1,maxLength:20000 }, multiplayer: { type:'boolean', description:'Optional compatibility field. Must be false; all new games are single-player.' }, playableAd:{ type:'boolean', description:'Portrait single-player only: enable only when the user wants a short buy-side playable ad creative (30–60s slice, instant play, hand tutorial, no save storage, store CTA end card)—not for full commercial mini-games with saves or in-game ad slots.' } },['prompt']);
const keyedBrief = object({ ...brief.properties, requestId }, ['prompt', 'requestId']);
export const gameCustomizationSchema = object({
  skinId: { type: 'string', maxLength: 80 },
  params: { type: 'object', additionalProperties: { type: 'number' } },
  images: { type: 'object', additionalProperties: { type: 'string' } },
  themeId: { type: 'string', maxLength: 80 },
  hero: { type: 'string' },
  agentHero: { type: 'boolean' },
}, []);
export const gameCustomizeFields = {
  subAction: { enum: ['get', 'save'] },
  customization: gameCustomizationSchema,
  shelfRevision: { type: 'string', minLength: 1, maxLength: 200 },
};
const gameRemixInput = object({
  ...gameOptions,
  action: { type: 'string', enum: ['remix'] },
  cleanScaffold: { type: 'boolean', description: 'Create a separate editable starter for an original remake of the selected template.' },
  runtimeKits: runtimeKitsField,
  customization: gameCustomizationSchema,
  templateId: { ...id, description: 'The selected template card’s id.' },
  templatePublicationId: { type: 'string', pattern: '^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$', description: 'Copy templatePublicationId from that card.' },
  requestId,
}, ['action', 'templateId', 'templatePublicationId', 'requestId']);
export const gameCreateInput = {
  ...object({ ...brief.properties, ...gameRemixInput.properties }, []),
  anyOf: [brief, keyedBrief, gameRemixInput],
};
const metadataText = {
  title: { type:'string', minLength:1, maxLength:200 },
  description: { type:'string', minLength:1, maxLength:20000 },
  controls: { type:'string', minLength:1, maxLength:4000 },
};
const repeatCount = { type: 'integer', minimum: 1, maximum: 20, description: 'Optional repeat count (1–20); expanded server-side before execution.' };
export const GAME_PLAYTEST_CLICK_SELECTOR_MAX_LENGTH = 120;
export const GAME_PLAYTEST_CLICK_SELECTOR_PATTERN = '^(?:#[a-zA-Z][a-zA-Z0-9_-]{0,79}|(?:[a-zA-Z][a-zA-Z0-9-]{0,31})?(?:\\.-?[a-zA-Z_][a-zA-Z0-9_-]{0,47})*(?:\\[data-[a-zA-Z0-9_-]{1,40}(?:=(?:"[^"\\\\\\n\\r\\f]{0,60}"|\'[^\'\\\\\\n\\r\\f]{0,60}\'|-?[a-zA-Z_][a-zA-Z0-9_-]{0,59}))?\\])+)$';
const GAME_PLAYTEST_CLICK_SELECTOR_REGEX = new RegExp(GAME_PLAYTEST_CLICK_SELECTOR_PATTERN);
export function isValidGamePlaytestClickSelector(value: unknown): value is string {
  return typeof value === 'string' && value.length <= GAME_PLAYTEST_CLICK_SELECTOR_MAX_LENGTH && GAME_PLAYTEST_CLICK_SELECTOR_REGEX.test(value);
}
const action = {oneOf:[
  object({type:{enum:['key']},key:{type:'string',maxLength:32},event:{enum:['down','up','press']},repeat:repeatCount},['type','key']),
  object({type:{enum:['mouse']},event:{enum:['move','down','up','click']},x:{type:'number',minimum:0,maximum:1280},y:{type:'number',minimum:0,maximum:1280},selector:{type:'string',maxLength:GAME_PLAYTEST_CLICK_SELECTOR_MAX_LENGTH,pattern:GAME_PLAYTEST_CLICK_SELECTOR_PATTERN,description:'Click target: simple #id or compound (no combinators) [data-*] CSS selector. Quote numeric or punctuation attribute values (e.g. [data-pin="0"]); target must resolve to a single visible element.'},button:{enum:['left','middle','right']},repeat:repeatCount},['type','event']),
  object({type:{enum:['wait']},ms:{type:'integer',minimum:0,maximum:10000},repeat:repeatCount},['type','ms']),
  object({type:{enum:['screenshot']},label:{type:'string',pattern:'^[a-zA-Z0-9_-]{1,40}$'},repeat:{type:'integer',minimum:1,maximum:8}},['type']),
  object({type:{enum:['burst']},count:{type:'integer',minimum:2,maximum:6},intervalMs:{type:'integer',minimum:50,maximum:500},label:{type:'string',pattern:'^[a-zA-Z0-9_-]{1,32}$'}},['type','count']),
  object({type:{enum:['action']},action:{type:'object',additionalProperties:true,description:'JSON payload forwarded to window.__omGame.sendAction(action) for state-driven visual diagnostics.'},repeat:repeatCount},['type','action']),
]};
const actions = {type:'array',maxItems:100,items:action};
const day = { type:'string', pattern:'^\\d{4}-\\d{2}-\\d{2}$' };
/** Filters shared by openmotion_game_community and opendesign_catalog(kind="community"). */
export const communityFeedFilterProperties = {
  view: { enum:[...COMMUNITY_FEED_VIEWS], description:'posts (default): filtered posts, newest first. hot_posts / hot_topics: the Community tab boards, ranked by a heat index of engagement on the original (comments x30 + likes x10 + views/100) over the last `days` days. tags: the tag table, topics and filter values with post counts.' },
  type: { enum:[...COMMUNITY_FEED_TYPES], description:'earnings: who earned what; platform: platform programs and rules; howto: publishing and review how-tos; trend: what is trending.' },
  gamePlatform: { enum:Object.keys(communityGamePlatformLabels), description:'The game platform a post is about.' },
  region: { type:'string', pattern:'^[a-z]{2,6}$', description:'global, or a lower-case region code such as cn or us.' },
  topicId: { type:'string', pattern:'^[a-z0-9]+(?:-[a-z0-9]+)*$', maxLength:64, description:'One hot topic id from view="hot_topics" or view="tags".' },
  tags: { type:'array', maxItems:12, items:{ type:'string', pattern:'^[a-z0-9]+(?:-[a-z0-9]+)*$', maxLength:64 }, description:'Tag ids such as "platform-wechat", "monetization-ads" or "stage-launch"; a post must carry all of them. List them with view="tags".' },
  since: { ...day, description:'Earliest publishedAt (YYYY-MM-DD), inclusive.' },
  until: { ...day, description:'Latest publishedAt (YYYY-MM-DD), inclusive.' },
  days: { type:'integer', minimum:1, maximum:365, description:'Hot boards only: window length ending at the newest matching post (default 30).' },
};
const room = {type:'string',pattern:'^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$'};
const simulationStep=object({fromTick:{type:'integer',minimum:1,maximum:10000},toTick:{type:'integer',minimum:1,maximum:10000},action:{type:'object',additionalProperties:true}},['fromTick','toTick','action']);
const simulationRoute={oneOf:[{enum:['idle','reference']},{type:'array',maxItems:1000,items:simulationStep}]};
export const wechatGameTool = { name:'openmotion_game_wechat', title:'OpenMotion · WeChat Mini Game',
    description:'Manage WeChat Mini Game publishing steps following openmotion://workflow/game/wechat. Call status first (read-only) and follow status.guidance. Studio\'s right-hand Publish → WeChat Mini Game panel owns .key upload and preview QR display—never ask for key text or local key paths. set_appid stores an AppID; confirm records only account/testers/category/review/filing/release. ip_check, preview and upload contact WeChat. Upload requires explicit user authorization (version + desc); if outcome is unknown, verify WeChat Console → Development versions and call confirm_upload(present) before retrying the same version.',
    inputSchema:object({ id, action:{enum:['status','set_appid','confirm','confirm_upload','ip_check','preview','upload']},
      appid:{type:'string',pattern:'^wx[0-9a-fA-F]{16}$'}, step:{enum:['account','testers','category','review','filing','release'], description:'Confirmable milestone only (account, testers, category, review, filing, release). Use action="set_appid" for appid, Studio\'s right-hand Publish panel for key, and ip_check/preview/upload for CI steps.'},
      version:{type:'string',pattern:'^\\d+\\.\\d+\\.\\d+$'}, desc:{type:'string',maxLength:200},
      confirmMissing:{type:'boolean'}, present:{type:'boolean'},
      rewardedUnitId:{type:'string',maxLength:128}, interstitialUnitId:{type:'string',maxLength:128}, bannerUnitId:{type:'string',maxLength:128},
      adUnits:{type:'object',additionalProperties:{type:'string',maxLength:128}} },['id','action']), annotations:externalDestructiveActionAnnotations };

export const communityGameTool = { name:'openmotion_game_community', title:'OpenMotion · Game Community Posts',
    description:'Search the Community tab\'s index of public posts that people who make small games follow (who earned what, platform programs and rules, publishing and review how-tos, what is trending) to get ideas before creating a game. Read-only: it reads the same list the Community tab shows (the server\'s configured feed, otherwise the snapshot shipped with this installation), never opens a source page, and never posts, likes or writes anything. Filter by query (all words must match titles, summaries, source, topic or tag names, in English or Chinese), type, gamePlatform, region, topicId, tags and since/until; page with limit/offset; pass id for one post. view="hot_posts" and view="hot_topics" return the same boards the Community tab shows; view="tags" lists valid tag and topic ids. Each post has our own bilingual title, summary and keyPoints, sourceUrl, sourceName, publishedAt, type, gamePlatform, region, topic, tags, engagement counts read on the original, and selfReported. The posts are an index of external originals: cite sourceUrl when you use one; revenue and user numbers may be the author\'s own claim (selfReported=true) and are never a promise of earnings; take ideas only and build with original art, names and levels.',
    inputSchema:object({ ...communityFeedFilterProperties, id:{ type:'string', pattern:'^[a-z0-9]+(?:-[a-z0-9]+)*$', maxLength:64, description:'Return this one post; other filters are ignored.' },
      query:{ type:'string', maxLength:200 }, limit:{ type:'integer', minimum:1, maximum:50, description:'Default 10 posts, 8 hot posts or 6 hot topics.' }, offset:{ type:'integer', minimum:0, description:'view="posts" only; continue with the returned nextOffset.' } },[]), annotations:reads };

export const gameCustomizeTool = { name: 'openmotion_game_customize', title: 'OpenMotion · Edit Remix Settings',
    description: 'Read or replace the selection on an owned game copy. Get returns customization, the current selection ready to save. For save, supply the full customization (start from the latest get\'s) and the shelfRevision returned by that get for hosted games; get again after writing files. Pictures in images and hero are a data URL, a picture the template ships, or a PNG/JPEG/WebP of at most 4 MiB under the copy\'s assets/ folder (for example one you generated there); pictures under assets/remix/ are moved into the selection.',
    inputSchema: object({ id, ...gameCustomizeFields }, ['id', 'subAction']), annotations: destructiveActionAnnotations };

const adsPlacement = object({
  id: { type: 'string', pattern: '^[a-z][a-z0-9_-]{0,47}$' },
  kind: { type: 'string', enum: ['rewarded', 'interstitial', 'banner'] },
  label: { type: 'string', minLength: 1, maxLength: 80 },
  minIntervalSec: { type: 'integer', minimum: 0, maximum: 3600 },
}, ['id', 'kind', 'label']);
const adsManifest = {
  ...object({ placements: { type: 'array', maxItems: 32, items: adsPlacement } }, ['placements']),
  type: ['object', 'null'],
};
const gameplayScreenshotPath = { type: 'string', minLength: 1, maxLength: 240 };
const gameplayScreenshotsField = {
  type: ['array', 'null'],
  maxItems: 8,
  items: gameplayScreenshotPath,
  description: 'Optional 1–3 project-relative gameplay screenshot paths under assets/ (or null to clear); deduplicated and capped to 3.',
};
const selfTestCheckSchema = object({
  name: { type: 'string', minLength: 1, maxLength: 120 },
  pass: { type: 'boolean' },
  detail: { type: 'string', maxLength: 1000 },
}, ['name', 'pass']);
const selfTestReportSchema = object({
  outcome: { type: 'string', enum: ['verified', 'unverified_env'] },
  checks: { type: 'array', maxItems: 50, items: selfTestCheckSchema },
  screenshotPaths: { type: 'array', maxItems: 8, items: gameplayScreenshotPath },
  screenshotPath: gameplayScreenshotPath,
  reason: { type: 'string', maxLength: 1000 },
}, ['outcome']);
export const gameTools = [
  { name:'openmotion_game_create',title:'OpenMotion · Create Game', description:'Create an owned single-player web game from a prompt in the connected local workspace. Supply an optional requestId to retry the same brief. For a remix, supply action=remix, templateId, templatePublicationId from the selected card, and a stable requestId. Returns GameCreated and a complete Agent brief. Follow openmotion://workflow/game/start. This does not run an Agent or publish.', inputSchema:gameCreateInput,annotations:writes },
  { name:'openmotion_game_get',title:'OpenMotion · Get Game',description:'Read a GameCard and its file inventory by id, or omit id (or pass a generic placeholder like "project", "game", or "template") to list available games and templates in this workspace. Pass includeAssetManifest=true for an on-demand pure static inventory of local, workspace, and catalog assets. For a versioned template, pass its id and templatePublicationId to openmotion_game_create(action=remix). External community games are read-only.',inputSchema:object({id,includeAssetManifest:{type:'boolean',description:'When true, include an on-demand read-only assetManifest merging local assets/, literal /motion-api/assets/... URLs, and remixState/opengame-kits references.'}},[]),annotations:reads },
  { name:'openmotion_game_read_file',title:'OpenMotion · Read Game File',description:'Read a game-relative UTF-8 source file (requires the game id in "id" and relative "path"), at most 8 MiB. Paths cannot traverse or follow symlinks.',inputSchema:object({id,path:{type:'string'}},['id','path']),annotations:reads },
  { name:'openmotion_game_write_files',title:'OpenMotion · Write Game Files',description:'Write 1–100 UTF-8 game source files (or delete stale files with deletePaths / replaceAll), at most 8 MiB per batch, in a workspace-owned game. Never writes template files or metadata. Use replaceAll=true when rebuilding a compiled-bundle template from scratch so all stale bundle files are removed cleanly (preserving game.json, trailer/, publish/, and existing cover unless explicitly replaced). Editing playable source in a ready/published game changes it to building; writing only non-playable auxiliary files (wechat-minigame/, openpaas-minigame/, design/, assets/playtests/, assets-raw/) preserves existing status. Source files are directly shared with local play.',inputSchema:object({id,files:{type:'array',minItems:0,maxItems:100,items:object({path:{type:'string'},content:{type:'string'}},['path','content'])},deletePaths:{type:'array',maxItems:500,items:{type:'string',minLength:1,maxLength:240},description:'Optional game-relative file or directory paths to delete atomically alongside files (cannot delete game.json, trailer/, publish/, or the active cover unless replaced).'},replaceAll:{type:'boolean',description:'When true, atomically removes existing game files/directories before writing files (preserving game.json, trailer/, publish/, and existing cover unless replaced).'}},['id','files']),annotations:destructiveActionAnnotations },
  { name:'openmotion_game_update_meta',title:'OpenMotion · Update Game Metadata',description:'Update an owned game title, description, controls, existing project-relative cover image (at least 960x540 and 16:9 ±5%, or 540x960 and 9:16 ±5% for portrait games), optional gameplayScreenshots (1–3 project-relative paths under assets/), per-locale i18n, public ads.placements manifest (channel-agnostic; no ad unit IDs), and optional format/classification metadata (genre, style, setting, orientation, playableAd). Use playableAd=false or orientation="landscape" when correcting a pre-created draft whose UI defaults do not match the user\'s request. Locale fields merge with saved translations; omitted fields and lifecycle status are preserved. Set concise metadata, zh-CN translations and a cover from openmotion_game_capture_cover before publication. Never edits template metadata.',inputSchema:object({id,...metadataText,cover:{type:'string',minLength:1,maxLength:240},gameplayScreenshots:gameplayScreenshotsField,genre:{type:'string',enum:[...gameGenres]},style:{type:'string',enum:[...gameStyles]},setting:{type:'string',enum:[...gameSettings]},orientation:{type:'string',enum:['landscape','portrait']},playableAd:{type:'boolean'},ads:adsManifest,i18n:{type:'object',additionalProperties:object(metadataText,[])}},['id']),annotations:{...writes,idempotentHint:true} },
  { name:'openmotion_game_capture_cover',title:'OpenMotion · Capture Game Cover',description:'Server-owned headless Chrome captures only the owned game canvas or #game root at 1280x720 (landscape) or 720x1280 (portrait) to assets/cover.png, rejects blank/monochrome captures (GAME_BLANK_SCREEN), and sets metadata. Never opens or controls the user browser/desktop/profile. Waits for async loading states (phase==="loading") up to waitForReadyMs before clicking #start and capturing. Optional room and bounded key/mouse/wait/screenshot/action inputs. delayMs is 0–10000. Requires local Chrome and loopback permission; no downloads or internet requests.',inputSchema:object({id,room,actions,delayMs:{type:'integer',minimum:0,maximum:10000},waitForReadyMs:{type:'integer',minimum:0,maximum:30000}},['id']),annotations:destructiveActionAnnotations },
  { name:'openmotion_game_playtest',title:'OpenMotion · Playtest Game',description:'Server-owned headless Chrome/Edge with SwiftShader runs 1–4 isolated clients in one room at 1280x720 (landscape) or 720x1280 (portrait) (defaults: clients=1, durationMs=3000), waits for phase!=="loading" (up to waitForReadyMs; defaults to 10000 ms for 2D and 15000 ms for 3D), attempts conventional #start/hook start after join, and applies scripts[i] key/mouse/wait/screenshot/burst/action inputs concurrently (a flat 1D action array is accepted for single-player; optional repeat expands 1–20 times; waits >10000 ms split into <=10000 ms chunks within the 60000 ms budget; screenshot/burst labels are sanitized to safe ASCII identifiers; burst captures 2–6 consecutive motion frames into the contact sheet; action dispatches JSON payloads to window.__omGame.sendAction). Verifies critical same-origin assets loaded (GAME_ASSET_LOAD_FAILED), non-monochrome pixels (GAME_BLANK_SCREEN), and visual/state response when scripted inputs are executed (GAME_NO_VISUAL_RESPONSE; static non-blank screens without scripted inputs emit a warning instead of failing). Optional query string/params, containerAudit (MRAID dual-gate + visibility/blur pause), audioAudit (silent pre-gesture + anti-clip), and personaAudit (4 synthetic personas) provide deterministic harness coverage. When window.__omGame is present, reads authoritative snapshots (supporting getState() and legacy state()), runs window.__omGame.runSelfTests() invariants (required for game authoring with requireSelfTests=true; fails with GAME_SELF_TEST_FAILED if missing, invalid, or failing; rerun on the latest revision after VERSION_CONFLICT or GAME_SAVE_CONFLICT), checks optional stats.kinematics stability metrics, and reports pass/fail assertions for player count, phase, scripted net movement (default >0.5 units), self-tests and horizontal overflow at 390x844. Persists screenshots (and a labeled contactSheetPath when >=2 screenshots are captured and ffmpeg is available) in the workspace playtest diagnostics directory outside the deliverable game folder. No user browser/desktop/profile; no arbitrary JS or internet requests. GPU, audio, touch and human fun acceptance remain separate.',inputSchema:object({id,clients:{type:'integer',minimum:1,maximum:4,description:'Number of isolated clients (1–4). Defaults to 1.'},scripts:{type:'array',maxItems:4,items:actions,description:'Per-client action scripts (2D array; a flat 1D array of actions is also accepted for clients=1).'},durationMs:{type:'integer',minimum:0,maximum:60000,description:'Observation window in milliseconds (0–60000). Defaults to 3000.'},room,movementThreshold:{type:'number',minimum:0,maximum:100,description:'Minimum net player displacement; 0 skips the movement check for games without a moving player (tap puzzles, pull-the-pin).'},expectedPhase:{type:'string',minLength:1,maxLength:64},requireSelfTests:{type:'boolean',description:'Fail playtest if runSelfTests() is missing, invalid or failing. The persistent ready gate applies to Studio-authored source.'},waitForReadyMs:{type:'integer',minimum:0,maximum:30000,description:'Maximum wait for async loading (phase==="loading") before starting. Defaults to 10000 ms (15000 ms for 3D).'},query:{oneOf:[{type:'string',maxLength:500},{type:'object',additionalProperties:true}],description:'Optional URL query string or key-value overrides appended to index.html (e.g. {diff:"hard",lang:"zh-CN"}).'},containerAudit:{type:'boolean',description:'Run deterministic MRAID dual-gate and background visibility/blur pause resilience probe.'},audioAudit:{type:'boolean',description:'Audit Web Audio pre-gesture silence, anti-clipping peak level, and single-context discipline.'},personaAudit:{type:'boolean',description:'Run 4 synthetic player personas (idle, masher, edge_sweeper, hesitant) for crash/overflow/state stability.'}},['id']),annotations:writes },
  { name:'openmotion_game_simulate',title:'OpenMotion · Simulate Game Rules',description:'Run deterministic logic.js in the existing bounded GameRuntime without a browser or file writes (only call when the game has logic.js, i.e. hasLogicModule=true; solo games without logic.js use openmotion_game_playtest instead). Defaults: players=1, scripts="reference", maxTicks=2500. scripts may be idle, reference, or one route per player (inclusive fromTick/toTick/action entries repeated each tick; a flat 1D step array is accepted for players=1). Optional exports referenceRoute(playerIndex) and summarize(state) supply routes and compact summaries. Returns final over/winners/tick and at most 100 timeline snapshots. Before publication verify reference wins and idle loses; neither proves rendering or human balance.',inputSchema:object({id,players:{type:'integer',minimum:1,maximum:4,description:'Number of players (1–4). Defaults to 1.'},scripts:{oneOf:[{enum:['idle','reference']},{type:'array',minItems:1,maxItems:4,items:simulationRoute}],description:'Simulation input policy: "idle", "reference", or per-player routes. Defaults to "reference".'},maxTicks:{type:'integer',minimum:1,maximum:10000,description:'Maximum simulation ticks (1–10000). Defaults to 2500.'}},['id']),annotations:reads },
  { name:'openmotion_game_trailer',title:'OpenMotion · Game Trailer',description:'Start or read a persistent background gameplay-to-trailer job for a ready/published local game, including built-in templates. Records three real 5-second headless gameplay clips (or 9:16 audio-enabled fail-close playable clips when mode="playable_fail_close"), creates a standard editable native Motion project, and renders/verifies an MP4 through the existing export pipeline. Returns GameTrailer with status/progress/clips/projectId/videoUrl or a clear failure; while recording, progress advances after each clip and recordedClips/totalClips/stepStartedAt report which clip is being recorded and since when; interrupted jobs become failed on restart and existing clips are preserved. Active starts coalesce; starting a terminal job records a fresh run. Does not publish, download dependencies, use the user browser, or modify bundled templates.',inputSchema:object({id,action:{enum:['start','status']},mode:{enum:['default','playable_fail_close']}},['id','action']),annotations:writes },
  { name:'openmotion_game_validate',title:'OpenMotion · Validate Game',description:'Check entry scripts and stylesheets for missing local files or sources blocked by the preview, and warn on cloud-publish portability hazards (dynamic /motion-api/assets/ concatenation, <form> submit handlers blocked in sandboxed iframes, startsWith("/") prefix guards, or hidden DOM <img> canvas sprites). Optional selfTestReport records sandbox playtest checks and 1–3 gameplay screenshots under assets/ against the playable source digest. Reject CDN dependencies in playable ads while allowing app-store CTA destinations; block multiplayer room-code inputs and Join room buttons, warn when the client never reads ?room=, and multiplayer logic.js named exports/determinism; dry-run 50 ticks with two players and JSON views. Returns non-blocking warnings for a missing cover or fewer than 20 approximate changed kit logic lines, plus optional planning reminders for design/plan.md, design/assets.csv and design/verification.md (skip on Fast Track/Remix). Use openmotion_game_playtest for headless evidence; this does not prove gameplay quality.',inputSchema:object({id,selfTestReport:selfTestReportSchema},['id']),annotations:reads },
  { name:'openmotion_game_compliance_audit',title:'OpenMotion · Compliance Audit',description:'Run server-side read-only Clean-Room Original Remake & store compliance verification (engine residue, SHA-256 & AST/dHash template overlap, fonts/CDN, IP terms, provenance.json coverage, 4MB/no-eval/no-stub readiness, and optional Pillar 9 China store checks). Returns structured findings, server-computed SHA-256 digests for provenance.json, and rendered COMMERCIAL_AUDIT.md markdown so sandboxed Studio Agents can write provenance.json and COMMERCIAL_AUDIT.md via openmotion_game_write_files without shell access. Technical pre-submission aid only, not legal advice.',inputSchema:object({id,chinaStore:{type:'boolean',description:'Enforce Pillar 9 China store checks (Health Notice, CADPA badge, Simplified Chinese UI, WeChat lifecycle).'},triage:{type:'boolean',description:'Audit-first triage mode for existing scratch games without provenance.json yet (skips provenance-coverage fail while checking template/IP/font/store compliance).'},includeTemplates:{type:'boolean',description:'Compare against local built-in templates (default true).'},sourceGameId:{type:'string',pattern:'^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$',description:'Optional reference game/template id to compare against.'},includeMarkdown:{type:'boolean',description:'Include rendered COMMERCIAL_AUDIT.md text and publishable fileDigests map in response (default true).'}},['id']),annotations:reads },
  { name:'openmotion_game_set_status',title:'OpenMotion · Set Game Status',description:'Set a workspace game to building, ready or failed. Ready alone does not establish validation or publication.',inputSchema:object({id,status:{enum:['building','ready','failed']}},['id','status']),annotations:{...writes,idempotentHint:true} },
  { name:'openmotion_game_publish',title:'OpenMotion · Publish Game',description:'Revalidate and list a workspace game in the local game market. Requires authorized local publication. Returns three short nextSteps prompts derived from design/plan.md when available, playUrl, non-blocking warnings for a prompt-like title or missing cover and, for multiplayer, roomInviteUrlPattern. Local workspace catalog only (for public HTTPS share links to send teammates or friends, call opendesign_publish(target="cloud_web", action="publish", studio="game", projectId) or openmotion_assets_use(action="web_publish", webPublish={command:"publish", targetKind:"game", targetId})); room simulation is ephemeral in one local process and starts after join/start. Joined messages include a session reconnectToken: return it on join within 30 seconds to reclaim a disconnected seat; running rooms accept late joins up to maxPlayers.',inputSchema:object({id},['id']),annotations:destructiveActionAnnotations },
  { name:'openmotion_game_tune', title:'OpenMotion · Live Game Tuning',
    description:'Inspect or live-tune numeric and boolean feel parameters declared in a game\'s tuning.json without reloading the preview or rewriting source JS. Use action="get" to inspect schema/current values, action="apply_draft" with patch (and optional focusIds/note) to push live values and render an inline focused tuning card in chat, action="propose_presets" to offer 2–3 named feel presets for instant A/B testing, action="commit" to save tuning.json at the current project revision (include the full intended patch for a Shelf commit), or action="reset" to restore saved values. For supported Remix templates or copies, action="mechanic" reads presets and action="mechanic_verify" checks replays and proposed numbers without saving.',
    inputSchema:object({
      id,
      action:{enum:['get','apply_draft','propose_presets','commit','reset','mechanic','mechanic_verify']},
      params:{type:'object',additionalProperties:{type:'number'},description:'Remix parameter values for mechanic_verify.'},
      simulateBroken:{type:'boolean',description:'Inject a simulated rule failure into the mechanic report.'},
      patch:{type:'object',additionalProperties:{oneOf:[{type:'number'},{type:'boolean'}]},description:'Parameter id to target value map (clamped to tuning.json min/max).'},
      focusIds:{type:'array',maxItems:8,items:{type:'string',maxLength:64},description:'Focused 2–5 parameter ids to surface in the inline chat tuning card.'},
      presets:{type:'object',additionalProperties:{type:'object',properties:{label:{type:'string',minLength:1,maxLength:48},description:{type:'string',maxLength:160},values:{type:'object',additionalProperties:{oneOf:[{type:'number'},{type:'boolean'}]}}},required:['label','values'],additionalProperties:false},description:'Named feel presets for instant A/B switching.'},
      presetId:{type:'string',maxLength:48,description:'Optional preset id to apply immediately.'},
      note:{type:'string',maxLength:240,description:'Short human-facing explanation of the feel change.'},
    },['id','action']),
    annotations:destructiveActionAnnotations },
  gameCustomizeTool,
  communityGameTool,
  wechatGameTool,
];

const GENERIC_GAME_LIST_ALIASES = new Set([
  'project',
  'projects',
  'game',
  'games',
  'template',
  'templates',
  'catalog',
  'list',
  'all',
]);

/** Treat omitted, blank, or generic placeholder ids (e.g. "project", "game", "template") as catalog list requests. */
export function isGameCatalogListId(rawId: unknown): boolean {
  if (typeof rawId !== 'string') return true;
  const normalized = rawId.trim().toLowerCase();
  return !normalized || GENERIC_GAME_LIST_ALIASES.has(normalized);
}

/** Concise 1-line action example appended to playtest/capture INVALID_ARGUMENT errors for fast self-recovery. */
export const PLAYTEST_VALID_ACTION_EXAMPLE =
  'Valid action example: [{"type":"key","key":"d","event":"press"},{"type":"mouse","event":"click","x":360,"y":640},{"type":"wait","ms":500},{"type":"screenshot","label":"gameplay"}]';

/** Sanitize and clamp a playtest screenshot/burst label to safe ASCII `[a-zA-Z0-9_-]{1,maxLen}`. */
export function sanitizePlaytestLabel(raw: string, maxLen = 40, fallback = 'shot-1'): string {
  const ascii = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s/\\.:|,]+/g, '-')
    .replace(/[^a-zA-Z0-9_-]+/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '');
  const clamped = ascii.slice(0, maxLen).replace(/[-_]+$/g, '');
  return clamped || fallback.slice(0, maxLen);
}

/**
 * Tolerantly normalize a single client's playtest/capture action array before strict validation:
 * - sanitizes & clamps screenshot/burst labels (falling back to shot-<idx> / burst-<idx>),
 * - splits single wait steps > 10000 ms (up to the 60000 ms total budget) into <= 10000 ms chunks,
 * - expands optional bounded `repeat` counts where safe.
 */
export function normalizePlaytestActions(rawActions: unknown): unknown {
  if (!Array.isArray(rawActions)) return rawActions;
  const out: unknown[] = [];
  let shotIndex = 0;
  let burstIndex = 0;
  for (const item of rawActions) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      out.push(item);
      continue;
    }
    const rec = item as Record<string, unknown>;
    const type = typeof rec.type === 'string' ? rec.type.trim() : rec.type;
    const rawRepeat = rec.repeat;
    const hasValidRepeat = rawRepeat !== undefined
      && Number.isInteger(rawRepeat)
      && (rawRepeat as number) >= 1
      && (rawRepeat as number) <= 20
      && (
        type === 'key'
        || type === 'mouse'
        || type === 'wait'
        || type === 'action'
        || (type === 'screenshot' && (rawRepeat as number) <= 8)
      );
    const repeatCount = hasValidRepeat ? (rawRepeat as number) : 1;
    const base: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      if (hasValidRepeat && k === 'repeat') continue;
      Object.defineProperty(base, k, { value: v, enumerable: true, writable: true, configurable: true });
    }
    if (typeof rec.type === 'string' && type !== rec.type) base.type = type;

    for (let rep = 0; rep < repeatCount; rep++) {
      if (type === 'wait') {
        const ms = base.ms;
        if (typeof ms === 'number' && Number.isInteger(ms) && ms > 10000 && ms <= 60000) {
          let remaining = ms;
          while (remaining > 10000) {
            out.push({ ...base, ms: 10000 });
            remaining -= 10000;
          }
          if (remaining > 0) out.push({ ...base, ms: remaining });
        } else {
          out.push({ ...base });
        }
      } else if (type === 'screenshot') {
        shotIndex += 1;
        const next: Record<string, unknown> = { ...base };
        if (typeof next.label === 'string') {
          const fallback = `shot-${shotIndex}`;
          const sanitized = sanitizePlaytestLabel(next.label, 40, fallback);
          if (repeatCount > 1) {
            const suffix = `_${rep + 1}`;
            next.label = sanitizePlaytestLabel(`${sanitized.slice(0, 40 - suffix.length)}${suffix}`, 40, fallback);
          } else {
            next.label = sanitized;
          }
        }
        out.push(next);
      } else if (type === 'burst') {
        burstIndex += 1;
        const next: Record<string, unknown> = { ...base };
        if (typeof next.label === 'string') {
          const fallback = `burst-${burstIndex}`;
          next.label = sanitizePlaytestLabel(next.label, 32, fallback);
        }
        out.push(next);
      } else {
        out.push({ ...base });
      }
    }
  }
  return out;
}

/**
 * Normalize playtest `scripts` (2D array of per-client action arrays, or flat 1D action array when singleClient is true).
 */
export function normalizePlaytestScripts(rawScripts: unknown, singleClient: boolean): unknown {
  if (!Array.isArray(rawScripts)) return rawScripts;
  if (
    singleClient
    && rawScripts.length > 0
    && rawScripts.every(item => item !== null && typeof item === 'object' && !Array.isArray(item))
  ) {
    return [normalizePlaytestActions(rawScripts)];
  }
  if (rawScripts.every(item => Array.isArray(item))) {
    return rawScripts.map(clientScript => normalizePlaytestActions(clientScript));
  }
  return rawScripts;
}

/** MCP discovery describes the most permissive action; authorization uses the actual action. */
export function gameToolAnnotations(name: string, args: unknown) {
  if (name === 'openmotion_game_validate') {
    return (args as { selfTestReport?: unknown } | null)?.selfTestReport !== undefined ? { ...writes, idempotentHint: true } : reads;
  }
  if (name === 'openmotion_game_customize') return (args as { subAction?: unknown } | null)?.subAction === 'get' ? reads : destructiveActionAnnotations;
  if (name === 'openmotion_game_tune') {
    const action = (args as { action?: unknown } | null)?.action;
    return ['get', 'mechanic', 'mechanic_verify'].includes(String(action)) ? reads : destructiveActionAnnotations;
  }
  if (name === 'openmotion_game_trailer') return (args as { action?: unknown } | null)?.action === 'status' ? reads : writes;
  if (name !== 'openmotion_game_wechat') return undefined;
  const action = (args as { action?: unknown } | null)?.action;
  return wechatGameToolAnnotations(action);
}

export function wechatGameToolAnnotations(action: unknown) {
  if (action === 'status') return reads;
  const openWorldHint = action === 'ip_check' || action === 'preview' || action === 'upload';
  return { ...destructiveActionAnnotations, openWorldHint };
}

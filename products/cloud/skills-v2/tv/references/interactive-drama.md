# Interactive Branching Drama

Authoring, dramatic pacing, pre-present structural auditing, and right-pane workbench handoff methodology for video-driven interactive branching dramas in TV Studio (active only when interactive story authoring is enabled for the session).

## 1. When to use interactive branching drama

Use this workflow when the user requests a video-driven choose-your-own-adventure drama, interactive film-game, multi-ending suspense/romance episode, variable-driven branching narrative, or wants to convert an existing linear TV canvas into an interactive playable story without mutating the source canvas.

- **Boundary with H5 browser games:** Use this workflow for video-scene interactive dramas built on a branching film graph (scene clips, timed choices, state variables, and playable video/storyboard scenes). Route code-rendered H5 visual novels, sprite-based text adventures, or interactive browser games to browser game production instead.

## 2. 0-to-1 creative blueprint & dramatic craft

When turning a short premise or rough idea into a playable Stage 1 interactive story:

1. **Compact, replayable scope:** Aim for **6–12 scenes** with a punchy opening hook (first 3 seconds establish stakes and dilemma), **2–3 high-stakes decision pivots**, diamond reconvergence hubs, **1–3 tracked state variables** (such as trust, clue count, suspicion, or affection), and **2–4 distinct endings** (`good`, `bad`, `true`, `hidden`, or `neutral`).
2. **Production-ready scene cards:** Populate every scene node with a concise title, concrete spoken dialogue or narration (`dialogue`), and an explicit visual direction prompt (`visualPrompt` covering setting, framing, character appearance, and mood) so the user can immediately preview/playtest in the right pane and trigger per-scene media generation without rewriting blanks.
3. **Diamond / branch-and-converge discipline:** Structure decisions to diverge for 1–2 payoff scenes, mutate state variables, and reconverge at shared structural beats before splitting into distinct endings. This keeps emotional agency high without multiplying video generation costs exponentially.
4. **Readable, high-stakes choices:** Give each option a concrete action verb (not vague mood words), and a distinct dramatic consequence.
5. **Cast and visual continuity:** For recurring characters, create a `cast` with stable IDs, names and descriptions. Bind each appearance through `characterIds`. Use a project `referenceAssetPath` for portraits. Set `production.stylePreset` for a matching look or describe the treatment in `stylePrompt`.
6. **Playable decisions:** Use state changes, movement, dragging, hotspots or quick reactions when they serve the story. Set `defaultBranchMode` for a consistent interaction and override it only where needed.

## 3. Branching story graph architecture

1. **Scene node roles:**
   - `main`: linear narrative spine advancing sequentially via `nextNodeId`.
   - `branch`: decision pivot presenting player choices or interactive triggers.
   - `converge`: rejoin beat controlling combinatorial explosion while reflecting earlier choices through state variables.
   - `ending`: terminal resolution carrying an explicit ending metadata block (`good`, `bad`, `true`, `hidden`, or `neutral`).
2. **State variables & guarded transitions:**
   - Declare typed variables (`number` with optional `min`/`max` bounds, or `boolean`, with optional HUD label when visible to players).
   - Mutate state via `effects` (`set`, `add`, `sub`, `toggle`) attached to choices or timed events.
   - Guard conditional choices or `condition_route` branches with `condition` clauses (`mode: "all" | "any"`, operators `eq`, `neq`, `gt`, `gte`, `lt`, `lte`). Always include an unguarded fallback branch on every `condition_route` event so runtime playback never stalls.
3. **Interactive mechanics & timing:**
   - **Choice prompts:** Trigger `at_end` or `at_time` (`triggerAtMs`), and let viewers choose at their own pace. When time pressure serves the story, set a positive `choiceTrigger.countdownMs` and a valid `timeoutChoiceId` or `timeoutTargetNodeId`.
   - **Branch interaction modes:** Support `drama_buttons`, `character_walk`, `prop_drag`, and `scene_hotspots`. Keep all stage coordinates (`xPct`, `yPct`, `startX`, `startY`, `dropTarget`) strictly within `0..100`, zone radius strictly in `(0, 45]`, and ensure a walking actor's starting point does not overlap an immediate trigger zone.
   - **Timed in-clip events:** `variable_adjust`, `condition_route`, clickable `hotspot` (`xPct`, `yPct`, `widthPct`, `heightPct` in `0..100`, positive dimensions), and `qte` (prompt, tap count, time window, explicit `successTargetNodeId` and `failTargetNodeId`).
   - Keep every `triggerAtMs` and `endAtMs` strictly inside `[0, durationMs]` of the scene's media duration (`triggerAtMs <= endAtMs`).

## 4. Zero-spend Stage 1 authoring, live presentation & honest handoff

1. **Zero-spend Stage 1 build:** Create the TV project (with interactive drama scenario) and author the complete branching story graph, state variables, dialogue, choice timing, and visual prompts at **zero generation spend**. Importing a linear canvas into an interactive story leaves the source canvas untouched and generates zero media.
2. **Audit before presenting:** Use the audit returned for the saved revision. If missing, run the read-only story audit. Fix blocking errors in the same story and check the updated result before offering a playtest.
3. **Present the interactive workbench directly:** Open the audited story by its story identifier in the right-pane **Interactive Studio**. For revisions, update the same story, check it again and refresh it in place.
4. **Handoff after a zero-media build:** Describe the playable choices and identify placeholder scenes. Guide the user to the available workbench controls.
   - In the right pane, choose **Play** (试玩) to try the branches.
   - In **Edit** (编排) or **Split** (分屏), choose **Produce** (出片) in the top bar. In the cloud, request missing images or missing videos there. Only scenes missing that asset enter the canvas quote and confirmation flow. Only successfully synchronized results return to the story.
   - Continue in the left conversation to revise scenes, choices, variables or endings.
5. **User-facing language:** Explain fixes through character names, scene titles and story consequences. In Chinese use 编排、分屏、试玩 and 出片 for the controls.

## 5. Mandatory pre-present deterministic audit & authoring checks

Use these checks to interpret the audit and repair the story:

1. **Valid entry & unique scene IDs (`missing_start_scene`, `invalid_scene_id`, `duplicate_scene_id`):** `startNodeId` must resolve to a unique existing scene.
2. **Zero broken transitions (`broken_choice_target`):** Every `nextNodeId`, choice `targetNodeId`, timeout target, hotspot target, condition-route branch target, and QTE success/fail target must resolve to an existing scene ID.
3. **Reachable endings & zero dead ends (`missing_endings`, `dead_end_branch`, `no_reachable_ending`):** Declare at least one `ending` scene, ensure every non-ending scene has at least one valid outgoing transition, and guarantee at least one path from `startNodeId` to an ending.
4. **Zero orphan scenes or inescapable cycles (`orphan_scene`, `unreachable_ending`, `inescapable_cycle`):** Every scene and ending must be reachable from `startNodeId`, and no reachable non-ending scene may be trapped in a loop with no path to an ending.
5. **Cast and timeout integrity:** Each referenced character must exist in the cast. Each timeout choice must belong to its scene, and every countdown needs a valid destination. Provide a fallback when a condition could lock the default choice.
6. **In-bounds timing & stage geometry (`timing_out_of_bounds`, `invalid_interaction`):** Every choice/event timestamp must sit within `[0, durationMs]`, every interaction zone must reference an existing `choiceId`, stage coordinates must stay in `0..100`, and zone radii in `(0, 45]`.
7. **Guarded condition fallback (`missing_condition_fallback`):** Every `condition_route` event should include an unguarded fallback branch so variable states never stall.
8. **Deep playback simulation & export readiness (in Interactive Studio):** Before final export or public sharing inside the right-pane Interactive Studio, remind the user to run the studio's full variable-path simulator and verify every non-placeholder scene has ready media (or explicitly confirm placeholders).

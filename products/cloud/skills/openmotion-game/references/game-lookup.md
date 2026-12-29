> Written for OpenMotion; see [source and execution notes](../PROVENANCE.md).

# Reference Grounding & Capability-Boundary Lookup Protocol

LLMs routinely blur signature UX/layout details of named hit games and overestimate accuracy on realtime 3D physics, feel constants, and constructive generators — shipping generic or broken approximations from memory. When a brief hits a trigger below, **perform 1–2 focused, read-only web searches via the host's search tool (when available) before writing `design/plan.md`**, strictly inside OpenMotion's local runtime boundaries.

> **Clarification on `game-flow.md` safety boundary:** Lookup here means **read-only research** for game mechanics, layout grammar, visual references, state machines, and parameter ranges — never download or execute remote scripts, install packages, call third-party generation APIs, or put external URLs in game files.

## 0. Catalog-First Grounding Before Memory or Web Search

When a read-only discussion or reference request names a specific title, template, or genre, inspect the OpenGame template/showcase index first via `opendesign_catalog(kind="templates", action="search", studio="game", query=...)` without creating a project:

- **Verify original-game claims:** Read each match with `action="get", referencePath="original"`. Attribute historical observations to the source that made them. Leave unverified controls and goals unknown. Use the full remix brief when the user asks for a new design. Never guess unverified engines or advise reverse-engineering / APK extraction.
- **Resilient retrieval:** On zero matches, make one follow-up query with split or bilingual (EN/ZH) synonyms before concluding nothing matches. Follow pagination cursors until all relevant candidates are loaded instead of summarizing a partial page.
- **Clean presentation:** Quote the catalog's official localized name for the user's language, and omit internal single-player or credit/spend caveats unless multiplayer or paid generation is actually requested.

## 1. Mandatory Lookup Triggers

| Domain | Trigger Condition | Research Target (Never Copy Assets or Full Repos) |
|---|---|---|
| **Named Reference Game & Genre Grammar** | Brief names a specific reference title (e.g., *"like Sheep a Sheep / Vampire Survivors / Balatro / Suika"*) or a distinctive sub-genre whose UX/layout structure defines the fun | Research that **exact reference game/genre first**: ① core loop & signature tension/lifelines; ② **spatial board/arena layout & information-visibility rules** (e.g., central staggered multi-layer mound + narrow-peek blind side-stacks + dimmed readable under-tiles); ③ visual vibe, palette mood & material feel; ④ key tuning baselines |
| **3D Physics & 3C** | Capsule/sphere wall-sliding, slope handling, arcade kart steering & drift state machine, FPS pointer-lock / aim-assist magnetism / recoil damping | State transitions, tangent projection math, playtested damping/friction ranges (GDC talks, arcade racer/FPS feel breakdowns) |
| **2D Feel & Physics** | Platformer jump-arc gravity curves, 2D circle/rigid-body stacking & impulse resolution (e.g., merge physics), steering/Boids avoidance | Tuned gravity/coyote/buffer ms ranges, stable fixed-step impulse and positional correction formulas |
| **Constructive Generation** | Guaranteed-solvable puzzle dealing (tile-stack, parking jam, sokoban), WFC/BSP map generation, A* / flow-field pathfinding | Constructive reverse-dealing algorithms, lightweight grid/graph solvers (pair with the spatial layout grammar above — never replace signature board structure with a flat academic grid) |
| **Vendored Engine APIs** | Non-trivial Three.js camera, instancing, raycasting, animation mixing, or shader patterns | Official Three.js docs/examples matching the draft's vendored `vendor/LICENSE-three.txt` / `vendor/three.module.min.js` (or `templates/game-kits/vendor/` when repo read exists) |

Skip lookup on simple, self-contained **Fast Track** briefs that name no reference game and need only straightforward rules, HUD layouts, or synthesized WebAudio blips.

## 1a. Idea Hunt: Community Posts (Read-Only, No Web Search)

When the user has no fixed idea yet ("what should I make", "what earns on WeChat", "what is trending"), or asks what a platform currently rewards or requires, call `openmotion_game_community` **before** `openmotion_game_create`. It searches the same index the Community tab shows and never needs a web search.

- **Find candidates:** pass a short query (English or Chinese) and narrow by content type, game platform, region, topic or tags; ask for the tag list when unsure of an id. The hot posts and hot topics boards show what makers are discussing now.
- **Offer 2–3 directions**, each with the post's title, one line on why it fits and its `sourceUrl`. Let the user choose unless they asked you to proceed.
- **Quote honestly:** revenue or user numbers marked `selfReported` are the author's own claim. Say so and never present them as expected earnings.
- **Take the idea, not the game:** carry over the loop, audience or platform rule a post describes. Art, names, characters and levels stay original, and platform rules in a post are a pointer to the official page, not a guarantee of review outcome.

## 2. Runtime-Safe Borrowing Priority

Every borrowed technique must execute cleanly inside OpenMotion's zero-CDN static bundle and deterministic `logic.js` VM (no `import`/`require`):

1. **P0 — Built-in OpenMotion primitives:** Use the libraries and CC0 models that fit the brief. Check the project inventory for available files.
2. **P1 — Reference game breakdowns & mechanics/parameter baselines (preferred):** Distill the reference game's spatial layout, visibility grammar, state machines, and tested parameter ranges; implement cleanly in original pure JS/CSS/art.
3. **P2 — Minimal same-stack JS/TS references:** Inspect only isolated algorithm snippets from lightweight Web/Canvas/Three.js examples. Never port heavy Unity/Godot scaffolds blindly or copy external asset URLs.
4. **P3 — Author from scratch:** Core game rules, UI, balance curves, and synthesized audio.

## 3. Distill Before Coding (Technical & Reference Brief)

Before coding, write a concise 5–8 line note in `design/plan.md`:
- **Reference layout & visual grammar (when referencing a game/genre):** Signature board/arena geometry, stacking/layering cues, what stays visibly dimmed vs truly hidden, and visual mood/palette alignment.
- **Mechanism:** Exact state machine or algorithm (e.g., 3-state kart drift; constructive reverse-deal over a staggered multi-layer mound + side blind stacks).
- **Parameter baseline:** Concrete starting numbers placed into `logic.js`'s top `config` block.
- **Runtime adaptation:** Coordinate axes, fixed-step `dt` normalization, and deterministic `ctx.random()` usage.

## 4. Offline / No-Search Fallback

If the connected host has no web search tool, never fabricate URLs or claim research occurred. Implement the cleanest proven mathematical approximation (e.g., tangent wall-slide projection, reverse-dealing puzzle generator, clamped spring-damped camera), expose every feel constant in `config`, and record the unverified baseline under `Known gaps (P2)` in `design/verification.md`.

# OpenMotion Design System

The maintained system lives in [`packages/design-system`](../packages/design-system/README.md). `tokens.json` generates both browser `tokens.css` and Studio `studio/tokens.css`; Studio semantic aliases, fonts, controls, materials, loading states, icon rendering and brand assets belong to this package. Application modules consume its entry points and retain their layout and interaction logic. The template browser now uses shared theme roles instead of a separate fixed palette.

React Button, IconButton, Slider and Remix Icon components are consumed from the published [`open-design-ui`](https://github.com/nexu-io/open-design-ui) npm package (`open-design-ui/*`), with its design tokens layered into Studio via `open-design-ui/tokens.css`.

Discover templates on the creation page uses rounded Tabs from `open-design-ui/tabs`. All shared Studio controls consume the unified `open-design-ui` package.

The server exposes the positive public-asset list at `/design-system/`, with `/design-system` as the read-only catalog and `/web/design-system/` as a compatibility URL alias. Stable README logos and font-license paths are generated mirrors. No npm workspace dependency or separate publication is introduced.

Brand materials are maintained in [the package Brandkit](../packages/design-system/brand/BRANDKIT.md) and [art direction](../packages/design-system/brand/MOTION_DESIGN.md); Library entries forward to those sources. They remain explicit creative context and do not automatically style authored videos. All Agents follow the [shared styling rules](../AGENTS.md#shared-design-system--required-for-every-agent).

Explore is the workspace homepage. Project links open the editor directly. The home/session/browser rules below describe retained source surfaces, not additional MVP navigation. Native project iframes and export content never import application theme styles.

## Measure component adoption and detached styles

Run `npm run design:metrics -- --base origin/main` after installing the locked dependencies. The command compares the current working tree with that Git revision using the same scanner. Omit `--base` for a snapshot. Read `dist/ui-metrics/report.md` for totals and examples or `report.json` for every occurrence, file, line, style family and classification. Use `--out <directory>` to choose the destination. Full PR checks attach both reports and show the summary.

| Metric | Unit and denominator |
| --- | --- |
| Component library coverage | Production Studio JSX source sites that resolve to Button, IconButton or Slider, divided by those sites plus native buttons and literal input ranges. Re-exports and renamed imports resolve to their defining component. A wrapper counts at its implementation. Loops count once. |
| Detached style rate | Detached occurrences divided by standard plus detached occurrences. Counts color, font size, spacing, radius and shadow decisions in Studio CSS, inline JSX style objects, statically extracted Tailwind classes, and authored stylesheets under `web/` and `mcp-ui/`. |

Named utilities compiled by the project's Tailwind theme, registered token references, and resets such as zero or currentColor count as standard. Explicit colors or fixed lengths count as detached even when they match a token's current value. Runtime style expressions and unresolved local variables are listed as unknown and excluded from the style denominator. Position, timing, media, SVG artwork, generated output, tests, the component library, its catalogue and the inspector are outside the scan. Generated HTML or class names assembled only at runtime have no static coverage.

Native buttons with explicit specialized roles (for example a switch) stay in the coverage denominator. A simple click-only button is a migration candidate. Other native controls need interaction review. The diff matches occurrences within each file by source context, family, value and status, and preserves repeated occurrences. Line shifts alone produce no delta. Review findings are informational. The existing native-control and token checks still apply.

## Visual foundation

Collapsible navigation uses explicit `data-collapsed` state for geometry and visibility. Keep `aria-hidden` and `inert` for accessibility and interaction blocking: modal focus management may temporarily hide background regions from assistive technology without collapsing them or moving the workspace.

产品界面视觉对齐到 **OpenDesign 主仓库 `20c49e75c`**。本次迁移只影响宿主 UI，保留现有首页、会话、浏览器、面板与时间轴的结构、尺寸、间距及行为。

来源与适配关系：

| OpenDesign 来源文件 | Motion 落点 | 迁移范围 |
| --- | --- | --- |
| `apps/web/src/styles/tokens.css` | `packages/design-system/tokens.json` → `tokens.css` | 双主题灰阶、品牌色、主要操作、圆角与阴影 |
| `apps/web/src/styles/base.css` | `base.css`、`fonts.css` 与 Studio 主题适配层 | Albert Sans 字体体系、中性键盘焦点；保留 Motion 字号、字重主体、行高和尺寸 |
| `apps/web/src/styles/material.css` | `packages/design-system/material.css` | Opaque menu/Popover surfaces, uniform modal scrims without blur, and reduced-transparency support |
| `packages/components/src/button.module.css` | `controls.css`、Studio `Button.tsx` 视觉钩子与 `packages/design-system/studio/adapter.css` | 中性主按钮、悬停与禁用视觉；保留原尺寸和事件 |
| `packages/components/src/form-controls.module.css` | `controls.css`、Studio `Input.tsx` 共享视觉钩子 | 面板底色与中性焦点；保留可见键盘焦点及错误状态 |
| `packages/components/src/dialog.module.css` | `material.css` | 实色浮层、12px 圆角、阴影和遮罩；保留定位、宽高、层级及关闭逻辑 |

采用按语义映射的样式迁移，不引入 OD React 组件包。OD 的 body 字重 600 与紧凑行高不全局照搬，以免改变 Motion 的文本换行和布局。共享设计变量仍以 JSON 为唯一真源，生成 CSS；材质降级变量集中在 `material.css`。产品流程见 [产品架构](product/architecture.md)。

## 视觉规范

Product UI uses opaque, solid theme surfaces aligned with the shared controls. Menus and Popovers use `--motion-floating-surface` through the common floating material recipe; do not introduce frosted glass, translucent content backgrounds or background blur. Modal scrims can dim the page with a uniform tint without blur. This rule does not alter authored video, imported artwork or their visual effects. The shared cover-caption treatment may soften the artwork beneath an overlaid title, with the effect clipped to the media cover.

Functional editor icons use Remix Icon 4.9.1, matching the [reference icon catalog](https://open-design-system-leon.leon-wcl.chatgpt.site/#/icons). Original vector paths are bundled in `packages/design-system/icons.svg`, with the upstream license and notice beside it. `packages/design-system/react/RemixIcons.tsx` provides the shared React interface and legacy-name mappings, with `studio/src/icons/RemixIcons.tsx` as a forwarding entry; `MotionIcon` uses the same vectors. React consumers inline the package-owned glyphs into their SVGs, with an explicit 24×24 viewBox and currentColor, so native-dialog controls remain visible when a sprite request would fail or the runtime disconnects. Static HTML can continue using the shared sprite URL. Brand avatars use the paired asset-logo background/ink tokens, providing a stable light backing for transparent source logos in either theme. Controls default to line icons; play/pause and explicit filled states retain distinct glyphs. Brand artwork and timeline drawing geometry remain separate. MVP asset-side tabs place module icons above their labels; inspector tabs and the preview title use text without icons. A tab strip with only one panel shows a plain heading without a selected underline. Selected editor side-panel tabs use a rounded neutral surface and semibold text. Other selected tabs use the strong neutral text token, semibold weight and a 2px neutral underline. Enabled toolbar toggles use the same strong text on an inset neutral background; inactive and disabled controls retain separate contrast levels.

The application header and template library share `packages/design-system/react/BrandLogo.tsx`, using the maintained `brand/openmotion-logo.svg` lockup: the unmodified upstream OpenDesign symbol with the OpenMotion name. The shared mask recipe follows the selected application theme through currentColor. Narrow editor headers show the same symbol without the wordmark. Original upstream assets and attribution remain in the package.

`packages/design-system/metadata.js` owns application titles, localized descriptions and Open Graph/Twitter cards. Website metadata and desktop product branding use the package-owned **OpenDesign** name and **Open-Source AI Game & Video Studio** headline across languages (while the repository and runtime package retain the **OpenMotion** technical identity); localized descriptions cover playable AI game and editable video creation, media and voice generation, templates and references. `npm run design:tokens` generates the marked HTML head blocks in Studio and the independent workbench; Studio updates the same fields when its language changes. Browser chrome colors follow the selected theme using generated shell tokens. The adaptive SVG favicon and opaque 32px/180px bookmark icons reuse the original symbol. The legacy `/favicon.svg` remains a generated mirror. Social cards reference the existing public, immutable 1280×640 brand artwork documented in the Brandkit. These are local application surfaces, so they declare `noindex, nofollow` and omit a public canonical/`og:url` rather than publishing local project or session URLs. Public hosting and social-crawler acceptance require a separately configured public site; these tags do not make loopback pages shareable.

Provider settings and model choices use locally bundled brand icons from `provider-icons.js`, with source revisions and licenses in [the provider notice](../packages/design-system/providers/NOTICE.md). Brand artwork retains its colors on a shared neutral tile in both themes; custom connections use initials and unverified brands use an explicit generic symbol.

| Interface role | Light | Dark |
| --- | --- | --- |
| Workspace | `#ffffff` | `#141516` |
| Panels and fields | `#fafafa` | `#202123` |
| Floating menus | `#ffffff` | `#242424` |
| Body text | `#494949` | `#e6e8e4` |
| Secondary text | `#5c5c5c` | `#c0c4bd` |
| Accent text | `#007106` | `#00ff08` |
| Selected indicators | `#007106` | `#00ff08` |
| Keyboard focus | N7 `#848484` | `#a0a69f` |
| Primary action | N11 `#121212` | N2 `#f7f7f7` |
| Primary action hover | N10 `#353535` | N4 `#dbdbdb` |
| Primary action text | N0 `#ffffff` | N11 `#121212` |

Primary actions use the shared neutral palette across application buttons, editor controls and dialogs. Light mode pairs an N11 surface with N0 lettering and an N10 hover surface; dark mode pairs an N2 surface with N11 lettering and an N4 hover surface. Both themes use OpenDesign B5 green for brand marks and progress indicators. Light mode uses B8 for accent text and selections, and dark mode uses B5. Media controls use translucent charcoal and light lettering over artwork.

Use `--design-shell` for navigation and `--design-card` for inline cards and prompt composers. Use `--motion-floating-surface` for neutral menus, popovers and dialogs. In dark Studio it follows the More menu token `--motion-editor-menu-bg`. Keep header, body and footer on the same surface.

The application header and left control rail share the `shell` background. The central workspace uses the `workspace` surface with a 4px outer inset and 10px corners; internal panel dividers remain local separators. Chrome icons use the muted `chrome-icon` role; `chrome-hover` and `chrome-active` provide distinct inset navigation states without raised shadows. Navigation width and opacity transition over 200ms while the editor and sidebar content stay mounted. Collapsed navigation is immediately inert and hidden from assistive technology; reduced motion disables transitions. The editor route shows the left control rail. Its Projects button toggles the project list. The OpenMotion wordmark returns to Explore and the account menu opens from the right edge of the header. When collapsed on desktop, a delayed hover reveals an opaque, anchored project-navigation preview using the same workspace surface, width, full workspace height and internal layout as the pinned sidebar. Its portal stays inside the application theme scope and follows the workspace bounds as the host resizes. The preview does not resize the editor or take focus; pointer travel into it is protected, and search focus keeps it open until dismissal. Mobile retains the click-operated drawer.

Albert Sans / 苹方统一用于界面与引导标题。时间码、编号与数值保留 Motion 已有的 IBM Plex Mono，不复制 OD 的 JiduMono 字体资产。本地字体及 SIL OFL 许可保存在 `packages/design-system/fonts/`。

- 正文 14px、控件 13px、说明 12px、密集标注至少 11px；标题 16 / 20 / 24 / 32px。
- Common spacing follows 4 / 8 / 12 / 16 / 24 / 32px. The shared radius scale is 2 / 4 / 6 / 10 / 12px (`xs` through `xl`); application controls use 6px, cards and menus 10px, and dialogs 12px.
- Standard application controls are 32px, compact controls 28px and icon buttons 32px. This is a deliberate global density setting shared by asset creation, navigation, settings and template browsing. The application header is 40px, with a 48px control rail, centered 32px square rail buttons and 18px rail icons; the nested MVP editor toolbar is 32px; panel headings retain their existing measured geometry. The editor toolbar and preview transport share the flat panel surface and subtle separator treatment. The toolbar uses equal side columns around its centered, content-sized editable project title, with a muted, tabular automatic-save indicator on the left and actions on the right; the template entry remains in the application rail.
- 常规反馈 150 / 200ms，点阵加载 1043ms；减少动态效果偏好停用循环动画。
- Studio saves Light, Dark or System in `hf-studio-ui-preferences`. System resolves before the first paint and follows live device changes; embedded editors continue to follow the host. Appearance cards preview the actual light/dark tokens, including the split System sample. Startup and crash recovery share a centered, bounded surface, rounded error details and themed actions; copy/export results use floating Toasts.

## 首页与全局导航

首页使用居中内容区、大尺寸新建入口、最近项目、分类模板与底部创作输入，沿用本仓库主题与字体。按用户反馈移除宣传标题和解释段落，仅保留功能标签。共享侧栏位于最左侧，展开 224px、收起完全隐藏；760px 以下为抽屉。主区域贴齐视口，移除全局顶栏和外层圆角容器；连接 Agent、模型设置、主题、语言收纳到侧栏。

The conversation and browser sit side by side from the top of the viewport. Their title and tab bars are both 40px high, use `--motion-inset`, and have 1px separators; the project toolbar belongs to the Artifact Viewer on the right. The browser provides tabs, an address bar, new-tab and close actions. Expand/restore and close stay at the far right of the tab bar, in that order; expand uses outward corners, restore uses inward corners, and narrow layouts use a return-to-conversation icon. The conversation defaults to 340px and resizes between 280px and 480px, capped at 42% of available width; below 900px, the workspace switches between conversation and browser. Closing either side preserves the other usable area, and restoring preserves width and tabs. Hiding only the editor does not remount the player or Dock. The sidebar uses the shared product brand without a redundant collapse arrow. Global navigation sits above the conversation, moves above the browser when the conversation is hidden, and uses a local upper-left button on the home page. Collapsing the sidebar leaves no icon rail. The browser uses compact tabs, a separate navigation button group and a rounded address bar; the selected tab scrolls into view automatically.

新建入口使用点阵底纹；项目卡片采用工程图标，避免把图标当作实际影片截图。模板使用已有真实封面，`kind=builtin` 显示「可以二次剪辑」；首页统一先选择模板，再从 Motion 模式输入框提交为会话，接入弹框保留复制指令。详情见 [首页与项目会话](project-workspace.md)。

## 文件与职责

```text
packages/design-system/
  tokens.json     唯一设计变量源，双主题与提取来源
  tokens.css      从 JSON 生成，不手工修改
  ui.css          可移植样式入口
  fonts.css       本地字体声明
  base.css        作用域基础样式、焦点、减少动态效果
  controls.css    按钮、输入、标签、空态、进度、加载
  material.css    浮层材质、弹窗遮罩及透明度降级
  icons.svg       共享线性图标
  theme.js        可选的整页外观控制器
  index.html     可交互组件目录 /design-system
  catalog.*      组件目录布局与交互
  fonts/         字体与授权文件
packages/design-system/studio.css      Shared Studio presentation
packages/design-system/tailwind.css    Generated semantic utility adapter
studio/src/motion/theme.css             Editor layout and token-based details
studio/src/motion/workspace.css         首页、共享侧栏、创作会话、模板卡片与窄屏适配
studio/src/motion/MotionStudioHost.tsx  顶栏品牌、工程、MCP 与模板插槽
studio/src/motion/ConnectionDialog.tsx  MCP 与模板统一弹框
web/connect.*                          接入页面、配置下载与指南
web/template-gallery.*                 成片卡片、预览、出处、分类与热度
shared/integration.ts                  客户端配置与 Agent 指引
```

`tokens.json` 以 `motion.ui-tokens@1` 标识版本。`shared` 定义跨主题变量，`themes` 定义同名的亮暗变量，统一生成 `--motion-*`。原参考项目的 `--mc-*` 改为独立命名空间；保留编辑器与接入内容需要的变量。小字号辅助文字、错误/警告与时间轴领域色保留 Motion 的可读性适配，未机械复制 OD 的较浅文字色；正文及状态文字对比度通过 4.5:1 检查。视频预览仍用独立深色遮罩，作品 iframe 不加载宿主样式。

Connection setup keeps its native dialog. Template discovery has a separate full-viewport gallery and detail dialog; Escape closes the active menu or detail before returning to the gallery. The package's `motion-media-label` recipe shares the gallery overlay surface, typography and rounded shape with the persistent purpose badges in onboarding video cards. Cards use immersive media and hover metadata, while author/source links, downloads and repository links remain in detail. Recreate copies the Agent instruction directly and reports success through the floating Toast layer. The right-aligned filter trigger shows only its icon, with an accessible name and a small active indicator; its menu aligns to the trigger's end and remains within viewport bounds. The legacy `/connect` address redirects to `?panel=connections`, while `?templates=1` opens discovery. See [template catalog data rules](template-catalog.md).

## 复用

Use the package entry points described in its [integration guide](../packages/design-system/README.md). Keep one maintained source; do not copy its styles into feature directories.

```html
<link rel="stylesheet" href="./design-system/ui.css">
<section data-motion-ui data-theme="light">
  <label class="ui-field">标题
    <input class="ui-input" placeholder="写一句，让人记住的话">
  </label>
  <button class="ui-button ui-button--primary">开始创作</button>
</section>
```

Tokens、基础规则和控件全部限定在 `[data-motion-ui]` 内，不重置外部宿主元素。主题由根容器的 `data-theme="light|dark"` 控制；没有该属性时按系统外观回退。宿主集成应直接设置容器属性。Studio 的 `[data-motion-studio]` 适配层按原生 `data-theme="paper"` 映射浅色，无该属性映射暗色。`theme.js` 用于本项目整页运行，操作 `document.documentElement`，移植到其他路径时同步调整其中的图标地址，嵌入其他应用时可不加载。

通用控件：`.ui-button` 支持 `--primary`、`--ghost`、`--accent`、`--danger`、`--sm`、`--icon`；`.ui-field` 与 `.ui-input` 用于原生表单；`.ui-badge` 表达状态；`.ui-empty`、`.ui-loader`、`.ui-progress` 提供空态与进度。图标用 SVG `use` 引用 `icons.svg#icon-*`，控制按钮须提供可读标签。

UI 主题不修改 Hyperframes 工程的 HTML、CSS 或 GSAP 动画。影片由工程源文件渲染，编辑器外观不会影响导出。

## 开发与验证

时间轴的素材操作栏是随选择出现的上下文入口，侧栏模型设置管理工作区能力（嵌入视图保留编辑器内入口），二者职责不同。操作栏复用 `--motion-*` 变量和原生时间轴状态；生成面板承载常用参数、候选与采用动作。完整的触发、隐藏、关闭/重开、时间参数和「交给 Agent」语义见 [时间轴交互设计](product/media-generation-design.md#时间轴交互规则及原因)。参考产品的价格或模型卡片不能直接成为本产品的收费与可用性说明。

```sh
npm run design:dev      # Independent visual workbench
npm run design:test     # Source-save, conflict and standalone checks
npm run design:tokens   # 修改 tokens.json 后生成 CSS
npm run design:check    # 检查生成同步、主题完整性、变量和文字对比度
npm run check          # 已包含设计检查
npm test
npm run test:studio
npm run typecheck:studio
npm run build:studio
npm run package:plugin
```

The independent visual workbench starts with `npm run design:dev` at `http://127.0.0.1:4187`; it can also run from a standalone copy of the package with `npm run dev`. Its inspector edits existing shared colors, fonts, radii, spacing, motion and component roles, reviews changes and saves the package token source plus generated styles. Agent edits use the same source, with refresh and conflict handling in the workbench. The application-hosted `/design-system` route is a read-only presentation with preview and JSON/CSS export. The workbench has no Studio, application-service or business-module dependency. See the [workbench guide](../packages/design-system/README.md#visual-editing-and-agent-editing) for scope and concurrency limits.

插件打包包含编辑器源码、构建产物、设计系统和字体许可。编辑器依赖本地 Hyperframes 服务，不再提供旧 Canvas 预览的单文件离线构建。

面板由原版 Dock 管理；1040px 以下顶栏允许换行，650px 以下模板库为单列。MCP、模板库、撤销/重做、历史、预览与布局入口均在顶栏对齐。预览关闭后可一键恢复；布局菜单提供面板显示、预设和重置，版本历史也是可拖动面板。面板边界使用连续 1px 分隔线，滑条使用 2px 轨道与 6px 滑块。验收覆盖深浅主题、键盘焦点、窄屏、原生编辑保存与撤销、版本恢复、布局恢复、模板切换、MCP 配置和真实 MP4 导出。


## Immersive template discovery

The Studio template library uses the editor's active light or dark theme. The
shared token source defines `gallery-surface`, `gallery-control`, `gallery-border`
and `gallery-stage-wash` in both themes. Studio's template aliases consume these
values alongside existing text, focus, selection, overlay and shadow tokens.
Video-overlay text retains its media-specific contrast independently of the theme.
Submission actions use the neutral primary-action roles in light mode and `brand`
with `on-brand` in dark mode. The reference-video entry uses the shared outlined
secondary button; other secondary actions use the same neutral control and menu
surfaces as the editor.

Sorting and industry pickers reuse Studio's Base UI `Menu` and radio items, with
an inline portal inside the native dialog, keyboard navigation and consistent
chevron spacing. The gallery has no separate playback toolbar button. Purpose
categories describe intended videos; style, industry and other facets remain
independently selectable. The full-window detail provides direct copy actions and
repository links without a second recreation modal.

Discovery headers and toolbars compose the shared `om-control-row`, `om-button`
and `om-field` recipes. The `om-search-field` variant keeps its icon, input and
shortcut centered with one outer focus treatment; `om-filter-pill` retains the
rounded category shape and semantic selected state. Search, categories, dropdowns
and icon actions share the 32px control height, with 6px control corners, 16px
icons and 8px gaps. In light mode, Template Library, Brand Kit and Skills category
filters share N11 selected surfaces with N0 text and N10 hover surfaces; selected
editorial labels inherit the same contrasting text. Dark-mode category colors
retain their existing theme roles. The library owns responsive geometry: a 320px desktop search,
a reserved GitHub badge width, equal industry/sort widths and a full-width search
row on narrow screens. Long dropdown labels truncate without moving the chevron.

The shared `Skeleton` primitive uses `skeleton-base` and `skeleton-highlight` tokens in both themes, with reduced-motion support. Catalog placeholders reserve the final card geometry; lazy poster placeholders stay static to avoid animating offscreen cards. Detail preview buffering and retry states stay inside the media frame. Discovery filter menus are non-modal, keep checkbox selection open, and expose removable condition chips. Search uses a single outer focus treatment; detail action rows and guide summaries share inset padding and rounded hover surfaces. Recreate and submit uses the bundled Remix git-branch icon.


## Interaction and feedback contract

This contract applies to new and changed product UI, including the editor, template discovery and native dialogs. The repository-wide entry is [AGENTS.md](../AGENTS.md#ui-design-system-and-interaction-feedback).

| Situation | Required presentation |
| --- | --- |
| Copy, save, download or other short action result | Floating Toast, outside document flow; no paragraph beneath the triggering button |
| Quick filtering or sorting | Anchored, non-modal shared Menu; immediate results, removable conditions and clear-all |
| Grouped multi-select filtering | Anchored, non-modal shared Popover with category tabs, a live draft match count, Apply and clear-current/clear-all actions |
| Resource loading | Shared Skeleton in the resource's reserved geometry; retain a usable poster during video loading |
| Resource failure | Recoverable state within that same reserved region, with retry or meaningful fallback |
| Persistent input validation | Associated with the field and its reserved error space; distinct from an operation-result Toast |

Use `useToast` with `StudioToastViewport`. All viewports and the connection notice share one document-level `StudioToastLayer` stack. Each owner retains its timers, dismissal and action identity; unrelated operation results are not coalesced. The stack scrolls within the viewport when needed. The connection notice appears once per outage and expires after three seconds, or disappears earlier on recovery. Repeated failed polls do not renew it; polling continues independently without dismissing other operation results. The layer uses the shared feedback-layer mounting primitive, which follows the active native dialog or shared application dialog marked with `data-feedback-modal` and uses the browser top layer where supported. Notifications remain visible and interactive above modal content while the surrounding overlay is transparent to pointer input. Do not create an ad hoc toast store or render `StudioToast` as an ordinary content row. Every Toast without an action expires after three seconds, including error and connection feedback, followed by the shared exit animation. A close button alone does not make a Toast persistent. Only Toasts with an explicit operation such as Undo, Retry or Download have no automatic timeout; they remain available until dismissed, completed or displaced by the bounded stack, prevent duplicate execution while pending, and remain retryable after failure. Tone and feedback presentation do not change this lifetime policy. Repeated messages coalesce by action identity as well as content so independent Undo targets stay distinct. A copy failure may expose selectable instruction content for recovery, but its notification still floats.

Menus, popovers and Toasts must open in the intended floating layer, stay inside viewport bounds and preserve the user's working context. Multi-select filter items keep their menu open. Escape dismisses the active menu first, returning focus to its trigger. Clicking a condition's remove action clears only that condition. Routine copy sends the complete brief to the clipboard in one action, without a second instruction modal.

Use semantic surface, text, border, selected, focus and overlay tokens in both themes. Hover backgrounds stay inside a rounded item with breathing room: standard discovery menus use 6px outer padding and 8px by 10px item padding; detail action rows use 10px by 12px padding and 8px corners. Keep chevrons in a fixed trailing slot. Composite search fields have one outer focus treatment, never a second inset input outline; keyboard focus remains visible.

Shared Skeletons reserve the final proportions, use subtle theme-aware contrast, and stop animation for reduced motion. Lazy offscreen poster placeholders remain static. Real images fade in after decoding, failed images retain a meaningful title fallback, buffering stays inside the video frame, and known failures end loading and expose retry. Keep transient notifications separate from these resource states. Do not add decorative status badges that duplicate adjacent metadata.

Browser acceptance includes actual open dropdowns, copy success/failure Toasts above a native dialog, stable content coordinates before/after feedback, keyboard dismissal, loading-to-content/error transitions, both themes and a narrow viewport. Source inspection and a component screenshot alone do not establish these behaviors.

The package-owned `studio/editor-workspace.css` defines continuous editor surfaces, panel dividers, layout-menu icon alignment and timeline control-column, row, grid and icon-control styling. Project navigation, dock panels, toolbars, preview transport and timeline boundaries use a single 1px line in the shared subtle-border role. Resize hit areas and active drag feedback retain their existing geometry. Studio supplies measured dock widths, row heights and tick spacing; both themes use the same semantic roles, and authored clip artwork remains independent.

The dark theme layers a near-black shell, charcoal workspace and lighter graphite menus. Current navigation pairs B5 lettering with a B10 background. Ordinary controls use a neutral hover surface. Image, video, audio and Agent icons keep their own semantic colors. Timeline track controls use a fixed 132px column in Motion Studio. The divider at time zero has no resize target. Project artwork and preview iframe colors are unaffected.

### Grouped discovery filters and alignment

The icon-only discovery filter opens an anchored, non-modal panel. Its 640px desktop layout combines category tabs with a two-column option grid. Choices remain a draft while switching tabs; a live count previews the result, Apply commits once, and dismissal discards changes. Quick purpose and industry controls still apply immediately. Clear selection resets the active group; Clear filters resets draft facets and editability while retaining the independent search. Applied conditions remain individually removable. Groups with more than twelve choices provide local search without losing hidden selections.

Header, content and footer share one panel gutter; detail navigation and body share one sidebar gutter. Trailing icon actions use fixed control geometry and do not shrink when labels wrap. Checkboxes retain visible outlines in both themes, and selected glyphs inherit the selected text role. Hover fills remain rounded and inset. Verify the opened panel and detail in both themes and at narrow widths; inspect visible SVG paths, not just the presence of an empty SVG element.

### Creative surfaces and execution

Application controls use the shared 32px `control` height, with 28px compact actions. The `om-control-row` recipe aligns search fields, plain or icon-bearing selects and adjacent icon buttons to the same baseline; leading artwork must not increase a trigger's height. Multiline fields and descriptive menu options can grow with their content. Creative surfaces use compact typography, 24px icon tiles, 64px decorative emblems and restrained card borders. Keep panel spacing in feature layout styles and all control, typography and material recipes in the package.

The package-owned `studio/application.css` provides creative media identities, prompt surfaces, suggestion cards, Agent messages and compact generation rows. The `creative-image`, `creative-video`, `creative-audio` and `creative-agent` semantic roles are defined for both themes in `tokens.json`. Icons and labels carry meaning alongside color. Generation rows use a 32px thumbnail or waveform, a single-line prompt, compact phase steps and expandable errors. Large decorative emblems remain limited to empty-state introductions. Orbit and waveform motion indicate an active task; real service phases drive submitted, creating and saved states without invented percentages. Reduced motion disables these animations, and hidden creation surfaces pause them. Known preview failures retain a static media emblem and the result action. Features own panel geometry, scrolling and task data; direct creation keeps its submit action outside the scrolling input area.

## UI craft and anti-patterns checklist

Every Agent authoring or reviewing Studio UI must check this list **before** writing CSS/JSX and **after** inspecting the rendered page in both light and dark themes. These rules distill recurring visual defects caught in live product review.

### 1. Surface restraint — no box-in-box, heavy borders, or resting fill clutter
- **Never nest bordered boxes inside bordered boxes (`box-in-box`).** Tool timelines, sidebar rows, browser items, composer wrappers, and workflow steps should rely on spacing, typography, and collapsible hierarchy rather than stacked frames.
- **Avoid repeating the selected Studio in a separate header.** Place the collapsed sidebar toggle beside the conversation title. Keep panel icons unfilled at rest and expose their state to assistive technology.
- **Align action menus with their triggers.** Use the shared `Menu` and the `MenuItem` icon slot so each icon stays vertically centered beside its label. For a trailing card action, use `align="end"` and keep viewport collision handling enabled. Verify the longest translated label in the narrow pane.
- **Use one hint per icon action.** Wrap the `IconButton` in Studio's shared `Tooltip` and give it a localized `aria-label`. Omit the native `title` so the browser cannot show a second hint. Verify hover, keyboard focus, Escape dismissal and updated labels after toggling.
- **Keep visual editing on the canvas.** Opening properties should preserve the preview width. Place the panel beside the selection when space permits, let users move it by its header and respect that position across selections. Constrain it to the visible canvas on resize. Keep scrolling local to the fields so actions remain reachable. Closing properties leaves the active tool and draft intact. Selecting the same element opens the panel again.
- **Make property values explicit.** Reuse Motion’s `ColorField` for text and background colors and Studio’s boxed `Select` for dropdowns. Match their resting surface to the other inputs in the panel. Keep color alpha independent of overall opacity and display both as percentages. Expand mixed spacing into labeled top, right, bottom and left values, centering each number between its stepper buttons.
- **Group sharing settings.** Anchor Share below its toolbar trigger. Keep the project toolbar’s only workspace visibility control inside Share, available to eligible team project owners even before publication. Disable it in read-only workspaces. Check link access permissions separately. Changing visibility must never publish a link. Allow dismissal from the canvas even when an iframe fills it.
- **Show the active canvas tool.** Use the neutral active surface for the pressed button and keep it distinct from hover after the pointer leaves. Show a pointer over selectable elements while editing, preserve text and drag cursors on panel controls, and restore the page cursor on exit.
- **Keep editor menus compact.** Use the `mini` mode tabs in the 48px embedded toolbar, with 32px export and share actions. Use an 8px gap between paired text actions such as Export and Share or Discard and Save. Open version and export menus below their triggers without resizing the preview. When a rounded preview already frames the content, continue the toolbar background around it and omit the bottom divider. Show each revision number once, mark the previewed version and keep its time aligned when names truncate.
- **Match embedded toolbar actions to Studio controls.** Use `--motion-radius-step-6` for the 6px corners of both icon and text buttons. The embedded UI library maps `--motion-radius-md` to 8px. Keep the rule scoped to action buttons so segmented tabs retain their own shape. In narrow headers, let the title truncate while keeping the adjacent edit icon at its original size.
- **Keep peer catalogs at the same level.** Put a catalog with its own search and results beside its peers in the main tab list. Show category filters only in the catalog they apply to and preserve the selection on return.
- **Use shared neutral interaction colors.** Dark Studio uses `--motion-hover` (#353535) for neutral hover fills and `--motion-chrome-active` (#242424) for persistent selection. Keep a text or icon cue for selection. Use the same roles in menus, navigation, conversations and embedded editors. Keep primary actions, warnings and keyboard focus distinct.
- **Keep labels and icon groups quiet.** Track labels need only a subtle tint. Show the main track and automatic approval state through their foreground color. Keep the review tool group transparent at rest and give feedback on the individual control. Use `--motion-chrome-icon` for secondary sidebar header icons at rest and `--motion-strong` on hover and keyboard focus. Keep the full `--motion-control-sm` target around each icon.
- **Keep conversation cards quiet and readable.** Use `--design-card` for large deliverables. In narrow status cards, keep the icon beside the first line of the heading and let the action wrap below the copy.
- **Share the viewer toolbar with embedded editors.** Keep one tab strip and one action row. Group annotation modes behind a single trigger. Keep the dark editor and viewer on the same workspace surface. Use the active tab for the project name and reserve the address field for navigation.
- **Let self-contained cover artwork sit on its card surface.** Use the card itself as the backdrop behind stacked thumbnails and decorative cover art. Scale the pill height, horizontal spacing and thumbnail dimensions together for single and stacked covers. Let tilted thumbnails rise above the pill and clip the bottom edge flush with it. Keep the label and hit area centered.
- **Keep placeholder text consistent.** Use the same type, weight and color for bracketed guidance and the example that follows it. Keep keyboard shortcuts visually distinct.
- **Keep comment actions consistent.** Use `--motion-weight-regular` on the send checkbox label and `--motion-radius-editor-control` on the batch send button. Scope these [design tokens](../packages/design-system/README.md) to the comment controls so adjacent icon buttons keep their shape.
- **Keep media upload targets stable.** Use one tile size for the empty upload slot, thumbnails and expanded add tile. Expand a stack on thumbnail hover or keyboard focus. Keep the corner add button in place when the pointer approaches it or its menu opens. Anchor toolbar menus to their trigger and let them flip when space runs out. Size nested search panels to the available space independently of the trigger width.
- **Never nest a menu panel surface inside a `Popover` (single floating container only).** The shared `<Popover>` already owns the outer floating panel surface (`popupSurface`: opaque background, subtle border, radius, and shadow). Inner `role="menu"` lists inside a `Popover` (such as browser `More` overflow menus or viewport dropdowns) must stay unstyled layout wrappers (`border: 0; background: transparent; box-shadow: none;`)—never apply `menuClasses.panel` or a second bordered box inside a `Popover`. For non-input Popovers, set `initialFocus={false}` so pointer-opening never flashes a raw rectangular focus outline on a header close icon.
- **Keep resting controls borderless and transparent.** Top-bar buttons, sidebar task rows, browser items, and composer triggers use a subtle tonal fill only on hover or when active. For settings triggers, derive the active state from an open popover or values that differ from the defaults. Selecting a module alone leaves its default settings trigger transparent.
- **Avoid heavy or incomplete borders.** Use a single `1px` hairline (`--motion-border-subtle`) only for true structural boundaries (such as pane dividers). Never stack thick borders, double outlines on focused inputs, or arbitrary accent background highlights on ordinary items.
- **Make campaign rows legible in dense account menus.** A genuine promotion may use its shared accent surface, but its offer headline, supporting benefit and discount marker need distinct visual weight in both themes. Let the benefit wrap to a second line when the menu is narrow; do not shrink it into unreadable text or hide the key benefit with an ellipsis.
- **Composite input wrappers own the single focus ring.** Whenever a bare `<input>` or `<textarea>` sits inside a rounded search, URL, or pill wrapper (especially auto-focused Popover inputs), suppress the inner control's `:focus-visible` outline at `:root[data-motion-ui][data-motion-studio]` specificity (or with `data-panel-search-input`) so global `:root[data-motion-ui] :focus-visible` outlines never punch a sharp inner rectangle through the wrapper; show a single subtle `:focus-within` ring on the outer container instead.
- **Use borderless tonal fills for conversation stream blocks, status notices, and nested actions.** User prompt bubbles (including collapsible long-message bars, pills, and fade overlays), attachment/context chips, stream status badges, live progress docks, paused/error/interrupted/connection notices, approval cards, inline code & code cards, diff headers, post-task changed-files lists, and deliverable cards must use clean, borderless (`border: 0`) rounded tonal background fills (`--motion-radius-xl`, `--motion-inset`, or subtle semantic `color-mix` tints with no outer frame borders or internal divider lines). Action buttons inside those surfaces (such as **Continue**, **Approve**, **Decline**, or **Configure**) must also remain borderless tonal (`color-mix(in srgb, var(--motion-text) 8–10%, transparent)`) or solid primary fills (`--motion-action`), and nested code/diff drawers should contrast via surface tone (`--motion-panel` inside `--motion-inset`) rather than borders. Avoid combining `.om-card` with bordered `.om-button` / `variant="secondary"` inside stream cards; prefer `Button variant="plain"` with borderless tonal classes and ensure `[data-motion-studio]` base rules (`.om-card`, `.om-badge`, `.om-button`, `.om-code-block`, `.om-creation-approval`) do not override `border: 0` via higher specificity.
- **Immersive inline text editing.** Renaming a task, conversation, project, or title happens directly in place on a transparent surface matching the display typography—no filled gray input box, no outer box border, and no redundant `✓` / `×` button chrome. Show at most a subtle bottom hairline on focus; commit on `Enter` or blur, and cancel cleanly on `Escape`.

### 2. Single-layer hover, matched radii, and zero layout jitter
- **Check picker focus after dismissal.** A pointer selection can return focus to the trigger. Once the menu closes and the pointer leaves, show its resting style. Preserve the focus indicator for keyboard navigation, active text inputs, and open pickers. Test both mouse selection and Tab / Escape in the shared field and its panel variants.
- **Keep mode switches in place.** When alternate galleries sit above a switch, give them the same responsive footprint. Check both button positions before and after switching in each direction at wide and narrow widths.
- **One hover surface per composite row, tab or attachment chip.** Let the outer container paint the hover background. Set `--studio-control-hover: transparent` on inner actions so the shared button rule respects that surface. Check the title and remove button separately in both themes. Preserve visible keyboard focus and give the remove icon a distinct hover color.
- **Preserve rounded hover geometry and inset padding.** Hover highlights must never snap to `border-radius: 0` or sit flush against text with zero padding. Match inner control radii to their container (or clip cleanly) and use circular (`999px`) hit targets for compact close icons.
- **Stable badge text.** Keep small navigation labels at their native scale and position. For emphasis, clip a brief highlight behind the text to the badge shape. Check legibility at peak brightness in both themes and omit decorative motion under `prefers-reduced-motion`.
- **Zero layout shift or hover jitter.** Never change `border-width`, `padding`, `height`, or wrap-triggering `font-weight` between resting, hover, and active states. Keep structural separators (such as split-pane or mode-switch dividers) always rendered instead of toggling them conditionally.
- **Keep pane toggles stationary.** Anchor the toggle to the workspace edge and reserve space in the toolbar underneath it. Verify repeated clicks without moving the pointer in side-by-side and stacked layouts.
- **Stable split-pane width across tab switches.** Give the conversation 35% and the viewer 65% of the space after the sidebar and divider. Keep at least 320px for each pane in side-by-side mode. Remember the user's adjusted ratio locally across conversations and reloads. Switching tabs, stacking panes, or temporarily hitting a size limit must preserve that preference.
- **Stable media and initial paint geometry.** Reserve card and masonry slots with shared `Skeleton` placeholders sized to their final aspect ratio—never flash generic circular placeholders before an image loads, never let waterfall grids jump during image decode, and prevent hydration/mount layout jumps across sidebar and main canvas on refresh.
- **Image composer settings.** In Design Studio, pair the image model list with its supported controls in one popover. Group visual style and lighting in Style & Mood. Include background there only when the model lacks a background control. Group local uploads and brand kits under **+** in every Design Studio module. Image design also includes the asset library there. Show selections in the draft. Omit Options when no settings remain. Keep the parameter panel open when switching models, retain compatible values and stack the two panes on narrow screens. Summarize aspect ratio, resolution and output count in one toolbar button. Use spaced dividers between the values and prefix the output count with `x`. Use plain section headings and highlight the current choice. For optional image parameters with no fixed default, put Smart first in the choice group. Selecting it clears that parameter’s override. Preserve explicit model defaults. Center the add glyph within its full square hit target.
- **Image Studio example collage.** Give the rectangular posters a common size, individual rotations and small vertical offsets. Enlarge the hovered or keyboard-focused poster about its own center, above the row. Keep adjacent cards in place and the remix action reachable by pointer, keyboard or touch.
- **Keep card actions available during hover video.** Put the video on the poster layer and retain the card's hover actions above it. Keep the media layer out of pointer hit testing so it cannot intercept those actions.
- **Scope preview dismissal to its anchor.** Check that a stationary pointer keeps the same preview open while adjacent carousels scroll. Dismiss or reposition it when its own rail or an ancestor scrolls.
- **Keep game gallery card hover actions neutral.** Use neutral surface and text tokens for the controls over gameplay footage, including their hover backgrounds.
- **Show gallery state in the card control.** Use the existing status label for active playback and reuse selection. Preserve the keyboard focus outline.
- **Use inline links for chat references.** A filename and optional clip name are enough to reopen a preview. Keep the link sized to its text and show selection in the viewer. Reserve cards for deliverables with additional useful content or actions.
- **Navigate app links within the app.** Recognize application routes before opening the artifact browser. Settings links preserve the conversation return path and the current shell presentation; generated handoff parameters such as `embed=1` must not hide the current app chrome. External websites and resource files retain their preview behavior, and modified clicks retain native browser navigation.
- **Give asset inspectors a full-height stage.** Anchor a flat transport beneath the artwork. Keep clip selectors content-sized, give the scrubber the remaining width and move numeric settings into a small anchored panel. Allow a second control row in narrow panes. Use the shared studio backdrop for depth and apply the transparency checkerboard within image bounds so the artwork retains its own colors.
- **Frame the entire skeletal action.** Include root motion and bone endpoints when opening a clip or fitting it to the viewport. Keep the camera still during playback and scrubbing so a user can inspect a joint up close. Check the widest pose and highest reach in both wide and narrow panes.
- **Load the next gallery rows ahead of the reader.** Omit “View all” when the gallery already loads every item on scroll. Keep workspace attachment pickers separate from gallery navigation. Measure lookahead against the scrolling pane. During a slow request, keep existing cards in place and reserve the incoming thumbnail and details areas with the shared skeleton treatment. Verify the transition with a delayed response in both themes, including keyboard retry and reduced motion.
- **Keep adjacent game composer options consistent.** Use neutral surface, border and text tokens for selected option pills. Show the current value as a short label and give leading icons the same footprint. When refining an icon, preserve its recognizable subject, such as the game controller for Genre.
- **Keep compact model pickers visually quiet.** Coordinate the trigger, Agent tabs and model rows around standalone provider marks. Preserve color artwork and adapt monochrome marks to the current theme. Keep model labels easy to scan.
- **Center radial appearance pickers on the preview.** Align the wheel and trigger centers when space permits. Check the nearest heading and shift the wheel at viewport edges. Place smaller swatches at equal angles with separate hit areas and localized accessible names. When the artwork identifies each choice, omit repeated captions and selection badges. Keep any soft edge confined to the outer decoration so the artwork stays sharp.
- **Keep details visible on selected navigation marks.** Pair the silhouette and its interior details for each theme. Odi uses a black silhouette with white eyes in light mode. In dark mode, draw the eyes directly in the solid active row color on a white silhouette. Preserve these colors throughout the hover animation.
- **Keep menu disclosure chevrons neutral.** Use the secondary text color for navigation chevrons. Let standalone labels use all remaining row width.
- **Initial page load.** Center the brand mark without a visible caption and expose loading progress to screen readers. Show project-specific text only when a project is opening. If startup fails, replace the mark with a localized retry action.
- **Unified brand loading mark for page, route, and stage loading.** Full-page, route-transition, project-opening, conversation-loading, and build-stage loading surfaces unify on `OpenDesignLoadingMark` (the desktop client's WebGL pixel-scan wordmark animation from `packages/design-system/loading.ts`, with automatic `prefers-reduced-motion` and static SVG fallback). Keep compact `12–16px` inline button/row spinners on lightweight CSS indicators so WebGL context limits are never exceeded. Inside dialogs, pair the static `.motion-loading-mark` wordmark with such a spinner. At that size the pixel scan makes the wordmark look blurred.

### 3. Concise hierarchy and progressive disclosure
- **Keep tabbed drawers compact.** Let the selected drawer tab name the view. Skip redundant titles and subtitles, keep essential notices visible, and align status tabs with the primary action. When space is tight, let the tabs scroll independently so the action stays visible. Reveal the selected tab on open and after automatic selection changes.
- **Keep generation settings compact.** Use a clear heading above smaller parameter labels. Keep model identity in the composer’s picker. When a slider has a numeric input, align it with the end of the label row and use it as the sole value display in that section. Keep the input aligned when a reset action appears.
- **Share neutral option states across parameter popovers.** Video settings and all Design Studio modules use `om-parameter-popover` from [Studio's shared controls](../packages/design-system/studio/application.css). Use `om-parameter-choices` for grouped buttons and listboxes for selectable rows. Keep resting options transparent over the inset group. Use the same neutral surface and strong text for hover, keyboard focus and selection. Let icons and checkmarks inherit the option color. Preserve the focus outline, status indicators and each group's column layout.
- **Explain the first action once.** On messaging setup screens, combine how to start and what syncs in one short introduction. Let the available platform buttons name the apps and omit duplicate card footers. Keep the section label smaller than the app names and trim vertical padding while preserving touch targets.
- **Keep empty and default views serene.** Show a focused title, one clean row of minimal quick-start cards (icon + short label, without verbose paragraphs or decorative arrows), and a clean composer.
- **Keep waiting-state copy brief.** Use a short line of secondary text to tell the user what happens next. Keep the current status and available action easier to scan. During game generation, route discovery through Play games while you wait in the waiting stage so the app can track the build while the player is away.
- **Keep local Studio update feedback with its action.** Float one notice with the update controls and restart status in the upper-right corner of the Game Studio preview. Use the workspace as the fallback anchor and preserve the toolbar and content geometry when the notice appears or is dismissed.
- **Hide secondary controls behind intentional triggers.** Tuck workspace resource pickers, extra creation modes, approval controls, and model/effort switches behind anchored `Popover` / `Select` triggers (`+`, `Explore more`, model trigger) rather than flooding the canvas with stat pills, long explanations, or duplicate standalone buttons.
- **Place secondary card actions in the top-right slot.** Actions such as version, history, and output belong in a quiet card header/top-right slot rather than inline inside the content body; keep workflow-level history visible at the top level rather than buried.
- **Eliminate redundant entry points.** Do not expose the same picker or switcher in two competing chrome locations on the same screen. When the row above a composer lists all modules, omit the matching dropdown and its reserved space inside the composer. When application navigation and the composer already provide the landing actions, show the conversation toolbar only for an open conversation or artifact viewer. In Game Studio conversations, place the model picker in the composer and keep the title and workspace controls in the conversation header. When a trial opens beside the Game Studio landing composer, hide the landing hero and conversation toolbar, and use the viewer's controls to close or switch the trial.
- **Keep game trial actions distinct.** Group Surprise me with neutral Previous and Next arrows. Give the arrows tooltips and accessible names. Keep Remix neutral. Place the 1-click reskin toggle directly below it and show its selected state while the panel is open. Place Open external in More.
- **Keep the game preview toolbar transparent.** Center the viewport and target controls over the game stage, and keep Reload beside the view tabs. Show the game's title and a disclosure chevron in the target switcher. Keep the chevron visible when the title is hidden in narrow panes. Show hover and open states on individual controls. Use a neutral device icon for every viewport preset and a check mark in the menu for the selection.
- **Keep Game Studio actions distinct from view tabs.** Use Preview and Code as the viewer tabs. Give the single Publish entry a text label and solid brand fill, and keep it visible in narrow previews. Use neutral styles for viewer tabs and Share. Indicate the selected Leaderboards or Templates tab with accent text.

### 4. Scalable controls, verified icons, and clear grouping
- **Keep authentication provider copy concise.** Reuse the hosted sign-in provider labels and ordering for configured providers; keep the label on a single line. Describe hosted navigation with accessible secondary metadata or a small external-link icon, not a parenthetical phrase inside the button.
- **Use `Select` dropdowns instead of wrapping tab strips for growing lists.** Any selector whose options can grow beyond 2–3 items (such as installed Local Agents, models, or providers) must use the shared `Select` component instead of flex-wrapping tabs that break into multiple rows and jitter on hover.
- **Verify every icon name against `packages/design-system/react/RemixIcons.tsx`.** Never guess unregistered Remix Icon names (which fall back to a broken/question-mark glyph). Use semantically distinct icons and colors to separate actions from items (e.g., `edit-line` for **New task** vs. `chat-1-line` for task rows, and crisp provider/model avatars).
- **Separate actions from lists with explicit section titles.** Always render clear vertical spacing and a quiet section heading (e.g., `Tasks` / `Pinned`) between top creation actions and item lists so they never visually merge.
- **Exact control-height parity, alignment, and text containment.** Adjacent single-line inputs (`.om-field`), `Select` triggers (`.om-select-trigger`), and inline action buttons (`.om-button` / `Button`) must share the exact design-system control height (`--motion-control`, `32px`, via `.om-control-row` or matching `height: var(--motion-control); min-height: var(--motion-control); padding-block: 0; box-sizing: border-box;`). Never invent arbitrary pixel heights (such as `38px`) on one side of a paired row or attach `h-auto` with extra vertical padding to buttons beside fixed-height `32px` inputs (since `[data-motion-studio] .om-field:has(input)` locks inputs to `32px` at higher specificity). Give action buttons `white-space: nowrap; flex-shrink: 0;` so trailing CTAs never wrap into narrow multi-line vertical stacks; enforce comfortable `line-height` and truncation (`min-width: 0; overflow: hidden; text-overflow: ellipsis`) so nothing overflows or collides onto one cramped line.
- **Action-first, plain-language settings and forms.** Lead configuration surfaces with live status and direct 1–2 click actions rather than multi-paragraph explanations or engineering jargon; tuck setup explanations and developer/protocol references behind collapsed `<details>` disclosures. Separate inline expandable forms inside cards with a single `1px` top hairline (`border-top: 1px solid var(--motion-border-subtle)`) instead of wrapping a bordered form box inside a bordered card.

### 5. Responsive layout, split-pane geometry, and floating-layer lifecycle
- **Keep long pickers scrollable.** Cap the menu at the smaller of its height limit and the space available on its anchored side. Keep scrolling inside the menu. In workspace pickers, focus the current workspace by ID on open and verify both ends are reachable by wheel and keyboard in a short window.
- **Reserve space for leaderboard row actions.** Keep the trailing action column in the row layout during hover, keyboard focus, and guided highlights. Keep Play, Remix, and stacked opportunity actions clear of titles and metrics. Let long titles truncate with an ellipsis.
- **Align adjacent discovery sections.** Share a centered content width and side gutters across shelves and promotional grids. Compare both edges above the maximum content width and at narrow sizes.
- **Keep file-list columns stable.** Align each file name to the start of its column, next to its icon. Align file sizes on a common edge and reserve space for trailing actions. Let only the file name truncate, and make the full path available on hover.
- **Show the viewport behind saved region annotations.** Preserve the screenshot's aspect ratio and draw the selection in the same coordinate space. Keep coordinates available when the preview is unavailable.
- **Never let `justify-items: start` shrink-wrap cards, forms, or rows.** `.om-card-stack` sets `justify-items: start`, which shrinks non-exempt children to `min-content` width and truncates inputs/labels inside half-width boxes. For settings cards, device lists, command panels, and multi-column forms, use a `justify-items: stretch` grid card (`width: 100%; min-width: 0; box-sizing: border-box;`) so headers, rows, inputs, and selects span 100% of the card width cleanly.
- **Use container-aware responsiveness for nested panes.** Detail panes nested beside one or more sidebars (such as Settings detail views) must use CSS `@container` inline-size queries rather than relying solely on viewport `@media` breakpoints, collapsing multi-column forms to one column and stretching primary CTAs cleanly at narrow container widths. Wrap long copyable commands/code blocks with `overflow-x: auto; max-width: 100%; word-break: break-all`.
- **Fill available width without over-stretching reading lines.** When a secondary side pane (e.g., Artifact Viewer) is closed, the primary workspace must fill 100% of remaining width while centering the conversation stream and composer within a comfortable `max-width`. On messaging setup screens, align the composer and connection card to the same maximum width and let each shrink within its available space. Preserve horizontal padding for message content and reply indicators, including when a long display name wraps.
- **Keep common controls in place across modules.** Within a Studio, keep the Agent selector and send controls in a consistent order and location. Group actions that fill the prompt with the example cards. Group motion with style and theme in Prototype and Mobile App. Let the brief define interaction scope in both modules and viewport size in Prototype. Keep the phone viewport for Mobile App. Match the parameter panel’s spacing and rounded choice groups in Style & Theme. Highlight one selection per group and allow extra space for longer labels. Check module switches at both wide and narrow widths so the controls remain accessible when a row wraps.
- **Keep creation landing composers in the reading order.** On opening a creation page, show the composer below the hero and above templates. Compare their tops and side edges at the same viewport and sidebar width across related Studio landing pages. Share the composer width and adjust hero spacing while keeping artwork, titles and shortcuts legible. Allow content to wrap in narrow panes. When the inline slot scrolls out of view, dock the same editor so the draft, attachments, and undo history survive the move.
- **Use one template chip across composers.** Create and the Studio composers share the Design Studio attachment chip with the neutral `--motion-inset` surface, a type icon, a single-line title and a remove action. Keep cover artwork on the picker cards. Inline chips should align with the first prompt line and leave the full width available to subsequent lines.
- **Complete responsive grids and accurate previews.** Ensure multi-column grids stay balanced without orphan gaps across desktop, tablet, and narrow breakpoints, and verify responsive device previews maintain accurate relative scale (desktop preview must never appear narrower than tablet/mobile).
- **Close floating popovers on route/view navigation.** Clicking an action inside a Popover or Menu that navigates elsewhere (such as opening Settings from the model picker) must immediately close the popup so it never lingers over the destination view.
- **Smooth, reduced-motion-safe transitions and tactile feedback.** Use shared duration and easing tokens (`--motion-duration-fast`, `--motion-duration-normal`, `--motion-ease-out`) for collapsible panels, expandable forms, row hover states, focus borders, and instant copy confirmation (`check-line` + `Copied`) alongside floating Toasts, disabling animations and transitions under `prefers-reduced-motion: reduce`.

### 6. Pre-write and browser self-check
1. Before editing UI, re-read this checklist and [AGENTS.md](../AGENTS.md#ui-design-system-and-interaction-feedback).
2. After building, inspect the live page in a real browser in **both light and dark themes** and at **wide and narrow widths**: verify paired inputs/selects/buttons share exact pixel heights and alignment, confirm cards/forms stretch full width without half-width shrink-wrapping or multi-line squished buttons, hover every row/tab/button, toggle active states, test inline rename (`Enter` / blur / `Escape`), open every `Popover`/`Select`/`Menu` (verifying a single floating surface with no inner box borders), navigate out of popovers, and verify loading/error transitions and `0` console errors.
3. **Distill recurring style-review feedback into the rules.** Whenever the user points out a generalizable UI or styling defect (e.g., extra borders, double-boxed menus/Popovers, misaligned controls, or layout jitter), fix the defect and record the reusable constraint here as well as in `AGENTS.md` (cross-referencing this checklist) so future generated UI stays constrained against repeating it.
